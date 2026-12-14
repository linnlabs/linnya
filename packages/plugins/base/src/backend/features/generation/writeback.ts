import { isDeepStrictEqual } from 'node:util';
import { registerDocumentAssetOwnership } from '@plugin/backend/documentAssetOwnership';
import type { GenerationOutput } from '@plugin/backend/pluginGeneration';
import type { SemanticRecordPort, SemanticRecordValue } from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import type {
  BaseGenerationTarget,
  BaseGenerationItem,
} from '../../../shared/definitions/generation';
import { readLayout } from '../baseDocument/content';
import { columnContext } from '../baseDocument/columns';
import { baseColumnTypes } from '../columnTypes';
import { checkSettings } from './settings';
import { ColumnFailure } from '../columnManagement/typePreview';
import { generationInputs } from './inputs';
import type { planGeneration } from './selection';

function generatedValue(
  output: GenerationOutput,
  previous: SemanticRecordValue | undefined
): SemanticRecordValue {
  if (output.kind === 'text') return output.text;
  const assets =
    previous && typeof previous === 'object' && 'kind' in previous && previous.kind === 'assets'
      ? previous
      : null;
  return {
    kind: 'assets',
    assetIds: [...new Set([...(assets?.assetIds ?? []), ...output.assetIds])],
    selectedAssetId: assets?.selectedAssetId ?? null,
  };
}
export function writeGenerationItem(
  db: PluginSqliteDatabasePort,
  project: string,
  records: SemanticRecordPort,
  target: BaseGenerationTarget,
  plan: ReturnType<typeof planGeneration>,
  batchId: string,
  id: string,
  output: GenerationOutput
) {
  const item = plan.items.get(id);
  if (!item || output.kind !== plan.config.settings.kind)
    throw new Error('生成结果与提交的项不符。');
  return createWorkspaceWriteTransaction(
    db,
    (): Extract<BaseGenerationItem, { state: 'skipped' | 'failed' }> | undefined => {
      const skip = (reason: Extract<BaseGenerationItem, { state: 'skipped' }>['reason']) =>
        ({ id, state: 'skipped', reason }) as const;
      const row = records.read(id);
      if (!row || row.inTrash || row.containerId !== target.containerId)
        return skip('row_unavailable');
      const source = records.readCellSource(id, target.columnId);
      if (source?.kind === 'generation' && source.batchId === batchId) return;
      const layout = readLayout(db, target.containerId);
      const column = layout.columns.find(c => c.columnId === target.columnId);
      if (column?.generation?.revision !== plan.config.revision) return skip('settings_changed');
      // 等待模型期间，其他文档也可能改型或删除本次使用的共享字段。
      try {
        checkSettings(db, project, layout, target.columnId, plan.config.settings);
      } catch (error) {
        if (error instanceof ColumnFailure) return skip('settings_changed');
        throw error;
      }
      // 来源替换可以不增加内容版本，不能仅靠行版本防止覆盖用户对同一值的接管。
      if (!isDeepStrictEqual(source, item.originalSource))
        return skip(source && source.kind !== 'generation' ? 'manual_value' : 'row_changed');
      if (
        row.revision !== item.revision ||
        generationInputs(records, row, plan.config.settings, layout.columns).revision !== item.inputs.revision
      )
        return skip('row_changed');
      // 评分上限等格式可在生成期间修改，写入必须使用事务内重读的列设置。
      const parsed = baseColumnTypes[column.type].parse(
        generatedValue(output, row.values[target.columnId]),
        columnContext({ records }, column)
      );
      if (!parsed.ok)
        return { id, state: 'failed', reason: 'invalid_response', message: parsed.message };
      const result = records.write(
        {
          kind: 'set',
          id,
          expectedRevision: item.revision,
          cells: {
            [target.columnId]: {
              value: parsed.value,
              source: {
                kind: 'generation',
                batchId,
                settingsRevision: plan.config.revision,
                inputRevision: item.inputs.revision,
                modelId: output.modelId,
              },
            },
          },
        },
        { idempotencyKey: `base:generation:${batchId}:${id}` }
      );
      if (result.kind === 'revision_conflict') return skip('row_changed');
      if (result.kind === 'record_unavailable' || result.kind === 'container_unavailable')
        return skip('row_unavailable');
      if (result.kind !== 'written') throw new Error(result.kind);
      // 宿主生成时登记项目归属；表内预览还需要文档归属，只能在格子接受结果后一起提交。
      if (output.kind === 'image')
        registerDocumentAssetOwnership({
          database: db,
          documentId: target.containerId,
          assetIds: output.assetIds,
          usageHint: 'base-cell-image',
        });
    }
  )();
}

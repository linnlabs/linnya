import { isDeepStrictEqual } from 'node:util';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BackendPluginDocumentChangeRecorder } from '@plugin/backend/documentChange';
import { createSemanticFieldPort } from '@plugin/backend/semanticFields';
import type { BaseGenerationSettings } from '../../../shared/definitions/generation';
import type { GenerationMessage } from '../../../shared/features/generation/messages';
import {
  generationKindFor,
  isGenerationOutputType,
} from '../../../shared/features/generation/outputTypes';
import { ColumnFailure } from '../columnManagement/typePreview';
import { requireColumn } from '../baseDocument/columns';
import { readLayout } from '../baseDocument/content';
import { commitLayout } from '../baseDocument/editLayout';
import type { BaseColumn, BaseLayout } from '../baseDocument/layout';

export function listReferenceImageFields(
  db: PluginSqliteDatabasePort,
  project: string,
  reference: BaseColumn | undefined
) {
  if (reference?.type !== 'relation' || !reference.targetTagId) return [];
  // 关系列保存的是目标标签。视图隐藏列或布局未绑定的共享字段也能作为参考图。
  return createSemanticFieldPort(db, project, reference.targetTagId)
    .list()
    .filter(field => field.valueType === 'asset_refs')
    .map(({ id, name }) => ({ id, name }));
}

export function checkSettings(
  db: PluginSqliteDatabasePort,
  project: string,
  layout: BaseLayout,
  output: string,
  settings: BaseGenerationSettings
) {
  const column = layout.columns.find(c => c.columnId === output);
  if (
    !column ||
    !isGenerationOutputType(column.type) ||
    generationKindFor(column.type) !== settings.kind
  )
    throw new ColumnFailure('invalid_definition', '生成方式和结果列的存储不符。');
  if (settings.inputColumnIds.some(id => !layout.columns.some(c => c.columnId === id)))
    throw new ColumnFailure('invalid_definition', '依据列已不在本表。');
  for (const match of settings.template.matchAll(/\{\{(\d+)\}\}/gu)) {
    if (!settings.inputColumnIds[Number(match[1]) - 1])
      throw new ColumnFailure('invalid_definition', '模板引用了不存在的输入序号。');
  }
  if (
    settings.inputColumnIds.includes(output) ||
    (settings.kind === 'image' && settings.referenceColumnId === output)
  )
    throw new ColumnFailure('invalid_definition', '结果列不能作为自己的依据。');
  if (settings.kind === 'image') {
    const ref = layout.columns.find(c => c.columnId === settings.referenceColumnId);
    if (settings.referenceColumnId && !ref)
      throw new ColumnFailure('invalid_definition', '参考图字段已不在本表。');
    if (settings.referenceFieldId) {
      if (!listReferenceImageFields(db, project, ref).some(f => f.id === settings.referenceFieldId))
        throw new ColumnFailure('invalid_definition', '关联参考图须指定目标标签上的图片字段。');
    } else if (ref && ref.type !== 'image')
      throw new ColumnFailure('invalid_definition', '参考图须来自图片列或关联记录的图片字段。');
  }
}
export function configureGeneration(
  db: PluginSqliteDatabasePort,
  project: string,
  msg: Extract<GenerationMessage, { op: 'configure' }>,
  recorder?: BackendPluginDocumentChangeRecorder
) {
  const { layout } = commitLayout(
    db,
    project,
    msg.containerId,
    msg.expectedLayoutRevision,
    raw => {
      checkSettings(db, project, readLayout(db, msg.containerId), msg.columnId, msg.settings);
      const column = requireColumn(raw, msg.columnId);
      const changed = !isDeepStrictEqual(column.generation?.settings, msg.settings);
      const generation = { revision: raw.revision + 1, settings: msg.settings };
      return {
        layout: {
          ...raw,
          columns: raw.columns.map(c => (c === column ? { ...c, generation } : c)),
        },
        changed,
        result: undefined,
      };
    },
    recorder
  );
  return { revision: layout.revision };
}

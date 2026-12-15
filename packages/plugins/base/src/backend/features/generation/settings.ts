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
import {
  generationInputTypes,
  isGenerationInputType,
} from '../../../shared/features/generation/inputTypes';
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
  if (column?.unique) throw new ColumnFailure('unique_unsupported', '设置生成列之前请先关闭“不允许重复”。');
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
/**
 * 依据列只能是内容为文字的列。只在建列和保存设置这两个写入口拒绝：
 * checkSettings 还用于提交与写回，规则收紧前存下的旧设置仍要能生成（组装提示词时跳过它们）。
 * 写入口不拒绝的话，命令行或 Agent 存下复选框、关联等依据列后，这些列从不进提示词，调用方却不知道。
 */
export function requireTextInputColumns(layout: BaseLayout, settings: BaseGenerationSettings) {
  for (const id of settings.inputColumnIds) {
    const column = layout.columns.find(c => c.columnId === id);
    if (column && !isGenerationInputType(column.type))
      throw new ColumnFailure(
        'invalid_definition',
        `依据列「${column.label}」是 ${column.type} 列，内容不能拼进提示词。依据列只能是这些类型：${generationInputTypes().join('、')}。${
          column.type === 'image' ? '图片列请作参考图（referenceColumnId）。' : ''
        }`
      );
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
      const active = readLayout(db, msg.containerId);
      checkSettings(db, project, active, msg.columnId, msg.settings);
      requireTextInputColumns(active, msg.settings);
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

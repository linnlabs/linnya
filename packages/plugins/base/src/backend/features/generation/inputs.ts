import { createHash } from 'node:crypto';
import type {
  SemanticRecord,
  SemanticRecordPort,
  SemanticRecordValue,
} from '@plugin/backend/semanticRecords';
import type { BaseGenerationSettings } from '../../../shared/definitions/generation';
import type { BaseColumn } from '../../../shared/features/baseDocument/layout';
import { isGenerationInputType } from '../../../shared/features/generation/inputTypes';
import { fileLinkName } from '../../../shared/features/fileLinks/fileLinkPaths';

/**
 * 文件列作依据时只把文件名交给模型：不读文件内容，也不把本机完整路径发到模型服务。
 * 输入版本也按文件名算，批量换位置（路径变了、文件名没变）不会让已生成的结果显示成过期。
 */
function modelInput(value: SemanticRecordValue | null): SemanticRecordValue | null {
  if (value && typeof value === 'object' && 'kind' in value && value.kind === 'files')
    return value.locators.map(fileLinkName).join('、');
  return value;
}
function chosenImages(value: SemanticRecordValue | undefined) {
  if (!value || typeof value !== 'object' || !('kind' in value) || value.kind !== 'assets')
    return [];
  return value.selectedAssetId ? [value.selectedAssetId] : value.assetIds;
}
function references(
  port: SemanticRecordPort,
  row: SemanticRecord,
  settings: BaseGenerationSettings
): readonly string[] {
  if (settings.kind !== 'image' || !settings.referenceColumnId) return [];
  const field = settings.referenceFieldId;
  if (!field) return chosenImages(row.values[settings.referenceColumnId]);
  // 回收或失去目标标签的关系仍保留边，但不能继续把旧资产作为模型输入。
  const assets = port
    .readTargets(row.id, settings.referenceColumnId)
    .flatMap(({ target, state }) =>
      state === 'active' && target.kind === 'record'
        ? chosenImages(port.read(target.id)?.values[field])
        : []
    );
  return [...new Set(assets)];
}
export function generationInputs(
  port: SemanticRecordPort,
  row: SemanticRecord,
  settings: BaseGenerationSettings,
  columns: readonly Pick<BaseColumn, 'columnId' | 'type'>[]
) {
  // 规则收紧前保存的设置可能选了复选框、关联这类列，它们的原始值（true、记录 ID）对模型没有意义。
  // 这里跳过而不让整列报错：用户不用先改设置也能继续生成，编辑设置时弹窗也不再显示这些列。
  // 跳过的列按空值计入输入版本，所以这类旧设置的已有结果会提示一次“需要重新生成”，与实际发送的提示词一致。
  const included = new Set(
    columns.filter(c => isGenerationInputType(c.type)).map(c => c.columnId)
  );
  const values = settings.inputColumnIds.map(id =>
    included.has(id) ? modelInput(row.values[id] ?? null) : null
  );
  const referenceAssetIds = references(port, row, settings);
  // 来源合同以安全整数保存输入版本。按输入顺序取 SHA-256 的前 52 位，其他列及行号不参与。
  const revision = Number.parseInt(
    createHash('sha256')
      .update(JSON.stringify([values, referenceAssetIds]))
      .digest('hex')
      .slice(0, 13),
    16
  );
  const used = new Set<number>();
  const inputs = values.map(v => (typeof v === 'string' ? v : v === null ? '' : JSON.stringify(v)));
  const template = settings.template.replace(/\{\{(\d+)\}\}/gu, (_match, raw: string) => {
    const i = Number(raw) - 1;
    used.add(i);
    return inputs[i];
  });
  const appended = inputs.filter(
    (_, i) => !used.has(i) && included.has(settings.inputColumnIds[i])
  );
  return {
    revision,
    referenceAssetIds,
    prompt: [template, ...appended].join('\n').trim(),
  };
}

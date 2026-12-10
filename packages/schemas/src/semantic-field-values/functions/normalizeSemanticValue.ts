import { isSemanticCalendarDate, semanticInstantMillis } from '../../semantic-value-parsing';
import {
  SemanticLayerError,
  type SemanticPropertyDefinition,
  type SemanticValue,
} from '../definitions/semanticFieldValue';

import { StructuredSemanticValueSchema } from '../definitions/structuredSemanticValue';

export const structuredStorageKinds = { object_refs: 'relation', asset_refs: 'assets', file_links: 'files', actor: 'actor', schedule: 'schedule' } as const;
export function isStructuredStorage(type: string): type is keyof typeof structuredStorageKinds {
  return Object.prototype.hasOwnProperty.call(structuredStorageKinds, type);
}

const MAX_TEXT_LENGTH = 10_000;

function invalid(property: SemanticPropertyDefinition, expected: string, value: unknown): never {
  throw new SemanticLayerError('invalid_value', `字段“${property.name}”需要${expected}`, {
    propertyId: property.id, valueType: property.valueType, received: typeof value,
  });
}

function resolveOption(property: SemanticPropertyDefinition, raw: unknown): string {
  if (typeof raw !== 'string') invalid(property, '选项名或选项 ID', raw);
  const option = property.options.find(candidate => candidate.id === raw) ??
    property.options.find(candidate => candidate.name.normalize('NFKC').toLowerCase() === raw.normalize('NFKC').trim().toLowerCase());
  if (!option) {
    throw new SemanticLayerError('invalid_value', `字段“${property.name}”没有选项“${raw}”`, {
      propertyId: property.id, options: property.options.map(candidate => candidate.name),
    });
  }
  return option.id;
}

/**
 * 写入前把值规整成唯一的存储形状。空值合同（读写与筛选共用）：
 * - `null` 表示清除，存储里没有这个键，即“未设置”；
 * - 空字符串与空列表同样存为“未设置”，存储里不会出现 `""` 或 `[]`，筛选“为空”只需判断键不存在；
 * - 勾选的 `false` 是一个值，与“未设置”分开存；筛选“未勾选”同时包含两者。
 * 返回 `undefined` 表示清除。
 */
export function normalizeSemanticValue(
  property: SemanticPropertyDefinition,
  value: unknown
): SemanticValue | undefined {
  if (value === null || value === undefined) return undefined;
  switch (property.valueType) {
    case 'object_refs': case 'asset_refs': case 'file_links': case 'actor': case 'schedule': {
      const parsed = StructuredSemanticValueSchema.safeParse(value);
      if (!parsed.success || parsed.data.kind !== structuredStorageKinds[property.valueType]) invalid(property, '对应存储的结构值', value);
      const cell = parsed.data;
      if (cell.kind === 'files') {
        if (new Set(cell.locators).size !== cell.locators.length) invalid(property, '互不重复的文件地址', value);
        if (!cell.locators.length) return undefined;
      }
      if (cell.kind === 'relation') {
        if (new Set(cell.targets.map(ref => JSON.stringify([ref.kind, ref.id]))).size !== cell.targets.length) invalid(property, '互不重复的目标', value);
        if (!cell.targets.length) return undefined;
      }
      if (cell.kind === 'assets') {
        if (new Set(cell.assetIds).size !== cell.assetIds.length || (cell.selectedAssetId !== null && !cell.assetIds.includes(cell.selectedAssetId))) {
          invalid(property, '有序且不重复的资产，选定项须属于本格', value);
        }
        if (!cell.assetIds.length) return undefined;
      }
      return cell;
    }
    case 'text': {
      if (typeof value !== 'string') invalid(property, '文字', value);
      if (value === '') return undefined;
      if (value.length > MAX_TEXT_LENGTH) invalid(property, `不超过 ${MAX_TEXT_LENGTH} 字的文字`, value);
      return value;
    }
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) invalid(property, '有限的数字', value);
      return value;
    case 'checkbox':
      if (typeof value !== 'boolean') invalid(property, 'true 或 false', value);
      return value;
    case 'date':
      if (typeof value !== 'string' || !isSemanticCalendarDate(value)) invalid(property, 'YYYY-MM-DD 格式的日历日', value);
      return value;
    case 'datetime':
      if (typeof value !== 'string' || semanticInstantMillis(value) === null) {
        invalid(property, '带时区的时刻，如 2026-11-10T09:30:00+08:00', value);
      }
      return value;
    case 'url': {
      if (typeof value !== 'string') invalid(property, '网址', value);
      if (value === '') return undefined;
      if (!URL.canParse(value)) invalid(property, '带协议的完整网址', value);
      return value;
    }
    case 'select':
      if (value === '') return undefined;
      return resolveOption(property, value);
    case 'multi_select': {
      if (!Array.isArray(value)) invalid(property, '选项列表', value);
      const ids = [...new Set(value.map(item => resolveOption(property, item)))];
      return ids.length ? ids : undefined;
    }
  }
}

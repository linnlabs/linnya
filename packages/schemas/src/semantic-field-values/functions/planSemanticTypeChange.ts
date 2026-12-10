import { SEMANTIC_VALUE_TYPES, SemanticLayerError, type SemanticFieldStorageType, type SemanticPropertyDefinition, type SemanticValue, type SemanticValueType } from '../definitions/semanticFieldValue';
import { convertSemanticValue, optionsForConversion, semanticValueText } from './convertSemanticValue';

// 达到这个规模的同步改型会占满 SQLite 的普通保存等待时间。
export const DEFERRED_RETYPE_SIZE = 100_000;
export function requireInteractiveRetypeSize(filled: number) {
  if (filled >= DEFERRED_RETYPE_SIZE) throw new SemanticLayerError('invalid_definition',
    '这一列已有十万或更多对象填写，暂不支持交互式整列改型。原字段和值已保留。');
}

export function requireSupportedFieldStorage(storage: SemanticFieldStorageType): SemanticValueType {
  const type = SEMANTIC_VALUE_TYPES.find(candidate => candidate === storage);
  if (!type) throw new SemanticLayerError('invalid_definition', `尚不支持此字段存储：${storage}`);
  return type;
}

/** 已填写的对象与标签默认值共同决定新选项。转换、统计和样例都来自同一次试转。 */
export function planSemanticTypeChange<Ref>(
  property: SemanticPropertyDefinition, toType: SemanticValueType, rows: readonly { ref: Ref; value: SemanticValue }[],
  defaults: readonly SemanticValue[], newId: () => string, visible: (ref: Ref) => boolean = () => true,
) {
  requireInteractiveRetypeSize(rows.length);
  if (property.valueType === toType) throw new SemanticLayerError('invalid_definition', `“${property.name}”已经是这个类型`);
  const texts = [...rows.map(row => semanticValueText(property, row.value)), ...defaults.map(value => semanticValueText(property, value))];
  const toOptions = optionsForConversion(property, toType, texts, newId);
  const target = { ...property, valueType: toType, options: toOptions };
  type Sample = { ref: Ref; from: string; to: string | null };
  const samples: { converted: Sample[]; failed: Sample[]; emptied: Sample[] } = { converted: [], failed: [], emptied: [] };
  const counts = { converted: 0, failed: 0, emptied: 0 };
  const outcomes = rows.map(row => {
    const outcome = convertSemanticValue(property, row.value, toType, toOptions);
    counts[outcome.kind]++;
    const group = samples[outcome.kind];
    if (group.length < 5 && visible(row.ref)) {
      group.push({ ref: row.ref, from: semanticValueText(property, row.value),
        to: outcome.kind === 'converted' ? semanticValueText(target, outcome.value) : null });
    }
    return { row, outcome };
  });
  const preview = { property: { id: property.id, name: property.name, valueType: property.valueType }, toType,
    toOptions, total: rows.length, ...counts, samples };
  return { property, preview, outcomes };
}

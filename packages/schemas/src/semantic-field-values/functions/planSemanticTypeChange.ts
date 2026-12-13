import {
  SEMANTIC_VALUE_TYPES,
  SemanticLayerError,
  type SemanticFieldStorageType,
  type SemanticNumberToText,
  type SemanticPropertyDefinition,
  type SemanticValue,
  type SemanticValueType,
} from '../definitions/semanticFieldValue';
import {
  convertSemanticValue,
  optionsForConversion,
  semanticValueText,
  type ConversionOutcome,
} from './convertSemanticValue';

export function requireSupportedFieldStorage(storage: SemanticFieldStorageType): SemanticValueType {
  const type = SEMANTIC_VALUE_TYPES.find(candidate => candidate === storage);
  if (!type) throw new SemanticLayerError('invalid_definition', `尚不支持此字段存储：${storage}`);
  return type;
}

type FieldValue<Ref> = { ref: Ref; value: SemanticValue };

/** 只在生成选项时额外遍历一次。预览仅保留每类五个样例，执行方可以逐项消费同一次试转。 */
export function scanSemanticTypeChange<Ref>(
  property: SemanticPropertyDefinition,
  toType: SemanticValueType,
  rows: () => Iterable<FieldValue<Ref>>,
  defaults: readonly SemanticValue[],
  newId: () => string,
  visible: (ref: Ref) => boolean,
  visit?: (row: FieldValue<Ref>, outcome: ConversionOutcome) => void,
  numberToText?: SemanticNumberToText
) {
  if (property.valueType === toType)
    throw new SemanticLayerError('invalid_definition', `“${property.name}”已经是这个类型`);
  function* texts() {
    for (const row of rows()) yield semanticValueText(property, row.value);
    for (const value of defaults) yield semanticValueText(property, value);
  }
  const toOptions = optionsForConversion(property, toType, texts(), newId);
  const target = { ...property, valueType: toType, options: toOptions };
  type Sample = { ref: Ref; from: string; to: string | null };
  const samples: Record<ConversionOutcome['kind'], Sample[]> = {
    converted: [],
    failed: [],
    emptied: [],
  };
  const counts = { converted: 0, failed: 0, emptied: 0 };
  let total = 0;
  for (const row of rows()) {
    const outcome = convertSemanticValue(property, row.value, toType, toOptions, numberToText);
    total++;
    counts[outcome.kind]++;
    const group = samples[outcome.kind];
    if (group.length < 5 && visible(row.ref)) {
      group.push({
        ref: row.ref,
        from: semanticValueText(property, row.value),
        to: outcome.kind === 'converted' ? semanticValueText(target, outcome.value) : null,
      });
    }
    visit?.(row, outcome);
  }
  return {
    property: { id: property.id, name: property.name, valueType: property.valueType },
    toType,
    toOptions,
    total,
    ...counts,
    samples,
  };
}

/** 内存适配器已有完整行集，保留其逐项结果。 */
export function planSemanticTypeChange<Ref>(
  property: SemanticPropertyDefinition,
  toType: SemanticValueType,
  rows: readonly FieldValue<Ref>[],
  defaults: readonly SemanticValue[],
  newId: () => string,
  visible: (ref: Ref) => boolean = () => true,
  numberToText?: SemanticNumberToText
) {
  const outcomes: { row: FieldValue<Ref>; outcome: ConversionOutcome }[] = [];
  const preview = scanSemanticTypeChange(
    property,
    toType,
    () => rows,
    defaults,
    newId,
    visible,
    (row, outcome) => outcomes.push({ row, outcome }),
    numberToText
  );
  return { property, preview, outcomes };
}

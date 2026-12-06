import { SemanticLayerError, type SemanticPropertyDefinition, type SemanticValue } from '../../../definitions/semanticLayer';
import { convertSemanticValue, keepExistingOptions, semanticValueText } from './convertSemanticValue';

/** 把后来写入的值按撤回后的定义转换。 */
export function translateSchemaChangeValue(
  kind: 'update_options' | 'change_property_type', value: SemanticValue,
  from: SemanticPropertyDefinition, to: SemanticPropertyDefinition,
): SemanticValue | undefined {
  if (kind === 'update_options') return keepExistingOptions(to, value);
  const outcome = convertSemanticValue(from, value, to.valueType, to.options);
  return outcome.kind === 'converted' ? outcome.value : undefined;
}

/** 没有 after 的历史差量只能按当时的数字规则重建写入值，才能分清原样数据与后来的手改。 */
export function reconstructLegacySchemaChangeValue(
  kind: 'update_options' | 'change_property_type', value: SemanticValue,
  from: SemanticPropertyDefinition, to: SemanticPropertyDefinition,
): SemanticValue | undefined {
  if (kind === 'change_property_type' && to.valueType === 'number') {
    const decimal = semanticValueText(from, value).replace(/[,，\s]/g, '');
    const number = Number(decimal);
    return /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(decimal) && Number.isFinite(number) ? number : undefined;
  }
  return translateSchemaChangeValue(kind, value, from, to);
}

/** 同一字段后来已被手动填写，撤回批次不能静默清空它或截掉一部分多选项。 */
export function assertEditedValueCanRevert(
  name: string, objectId: string, current: SemanticValue, restored: SemanticValue | undefined,
): void {
  if (restored === undefined || (Array.isArray(current) && Array.isArray(restored) && current.length !== restored.length)) {
    throw new SemanticLayerError('undo_conflict', `“${name}”后来填写的值无法按原定义完整保留，先处理该值再撤回`, { objectId });
  }
}

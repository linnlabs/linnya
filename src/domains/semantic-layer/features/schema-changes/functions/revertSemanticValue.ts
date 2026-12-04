import { SemanticLayerError, type SemanticPropertyDefinition, type SemanticValue } from '../../../definitions/semanticLayer';
import { convertSemanticValue, keepExistingOptions } from './convertSemanticValue';

/** 转回原定义与重建旧批次的改后值，使用同一方向明确的转换。 */
export function translateSchemaChangeValue(
  kind: 'update_options' | 'change_property_type', value: SemanticValue,
  from: SemanticPropertyDefinition, to: SemanticPropertyDefinition,
): SemanticValue | undefined {
  if (kind === 'update_options') return keepExistingOptions(to, value);
  const outcome = convertSemanticValue(from, value, to.valueType, to.options);
  return outcome.kind === 'converted' ? outcome.value : undefined;
}

/** 同一字段后来已被手动填写，撤回批次不能静默清空它或截掉一部分多选项。 */
export function assertEditedValueCanRevert(
  name: string, objectId: string, current: SemanticValue, restored: SemanticValue | undefined,
): void {
  if (restored === undefined || (Array.isArray(current) && Array.isArray(restored) && current.length !== restored.length)) {
    throw new SemanticLayerError('undo_conflict', `“${name}”后来填写的值无法按原定义完整保留，先处理该值再撤回`, { objectId });
  }
}

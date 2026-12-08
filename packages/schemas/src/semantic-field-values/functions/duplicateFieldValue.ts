import {
  SemanticLayerError,
  type SemanticPropertyDefinition,
  type SemanticValue,
} from '../definitions/semanticFieldValue';

type Field = Pick<SemanticPropertyDefinition, 'valueType' | 'options'>;

/** 存储里的选项 ID 属于原字段。其他值已完成归一化，尤其不能在复制时重算周期的下次时间。 */
export function duplicateFieldValue(source: Field, destination: Field) {
  const ids = new Map(
    source.options.map((option, index) => [option.id, destination.options[index].id])
  );
  function option(id: string) {
    const copy = ids.get(id);
    if (!copy) throw new SemanticLayerError('invalid_value', '值引用了字段定义中不存在的选项');
    return copy;
  }
  return (value: SemanticValue): SemanticValue => {
    if (source.valueType === 'select' && typeof value === 'string') return option(value);
    if (source.valueType === 'multi_select' && typeof value === 'object' && !('kind' in value))
      return value.map(option);
    return value;
  };
}

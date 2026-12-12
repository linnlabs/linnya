import {
  SEMANTIC_OPTION_CATEGORIES, SEMANTIC_OPTION_COLORS, SemanticLayerError,
  type SemanticOptionAppearance, type SemanticSelectOption, type SemanticValueType,
} from '../definitions/semanticFieldValue';
import { cleanSemanticName } from './normalizeSemanticName';

type OptionInput = SemanticOptionAppearance & { readonly id?: string; readonly name: string };

/** 省略元数据表示保留，显式 null 才清除。只编辑名称的入口也能保住已有颜色与类别。 */
export function editSemanticOptions(
  type: SemanticValueType, existing: readonly SemanticSelectOption[], input: readonly OptionInput[], newId: () => string,
): SemanticSelectOption[] {
  const choice = type === 'select' || type === 'multi_select';
  if (choice !== Boolean(input.length)) {
    throw new SemanticLayerError('invalid_definition', choice ? '单选、多选字段至少要有一个选项' : '只有单选、多选字段有选项');
  }
  const byId = new Map(existing.map(option => [option.id, option]));
  const seenIds = new Set<string>();
  const names = new Set<string>();
  return input.map(option => {
    const previous = option.id === undefined ? undefined : byId.get(option.id);
    if (option.id !== undefined && (!previous || seenIds.has(option.id))) {
      throw new SemanticLayerError('invalid_definition', '选项 ID 不属于此字段或重复');
    }
    const id = option.id ?? newId();
    const name = cleanSemanticName(option.name);
    const key = name.toLowerCase();
    if (names.has(key)) throw new SemanticLayerError('invalid_definition', '选项名重复');
    names.add(key);
    seenIds.add(id);
    const category = option.category === undefined ? previous?.category : option.category;
    const color = option.color === undefined ? previous?.color : option.color;
    if (category != null && !SEMANTIC_OPTION_CATEGORIES.includes(category)) throw new SemanticLayerError('invalid_definition', '未知选项类别');
    if (color != null && !SEMANTIC_OPTION_COLORS.includes(color)) throw new SemanticLayerError('invalid_definition', '未知内容色相');
    return { id, name, ...(category == null ? {} : { category }), ...(color == null ? {} : { color }) };
  });
}

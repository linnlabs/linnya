import type { CustomSelectOption, CustomSelectOptionValue } from '../definitions/selectMenu';

function optionMatches<Value extends CustomSelectOptionValue>(
  option: CustomSelectOption<Value>,
  query: string,
): boolean {
  const words = [option.text ?? option.label ?? '', ...(option.keywords ?? [])];
  return words.some(word => word.toLocaleLowerCase().includes(query));
}

/**
 * 按搜索词筛选菜单的一级选项：显示文字或 keywords 含有搜索词（不分大小写）即保留。
 * 分组标题只在组内还有命中项时保留；分隔线在筛选结果里没有意义，一律去掉。
 * 子菜单里的项不参与搜索，父项按自己的文字匹配，命中后仍可展开子菜单。
 */
export function filterSelectOptions<Value extends CustomSelectOptionValue>(
  options: readonly CustomSelectOption<Value>[],
  rawQuery: string,
): readonly CustomSelectOption<Value>[] {
  const query = rawQuery.trim().toLocaleLowerCase();
  if (query === '') return options;

  const result: CustomSelectOption<Value>[] = [];
  let pendingGroup: CustomSelectOption<Value> | null = null;
  for (const option of options) {
    if (option.isGroup) {
      pendingGroup = option;
      continue;
    }
    if (option.isSeparator || !optionMatches(option, query)) continue;
    if (pendingGroup) {
      result.push(pendingGroup);
      pendingGroup = null;
    }
    result.push(option);
  }
  return result;
}

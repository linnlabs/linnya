import { matchesSearchQuery } from '../../text-search';
import type { CustomSelectOption, CustomSelectOptionValue } from '../definitions/selectMenu';

function optionMatches<Value extends CustomSelectOptionValue>(
  option: CustomSelectOption<Value>,
  query: string,
): boolean {
  // keywords 不显示，只作别名按词首命中，避免看不见的英文名让无关选项出现在结果里。
  return matchesSearchQuery([option.text ?? option.label ?? ''], query, { aliases: option.keywords ?? [] });
}

/**
 * 显示文字和 keywords 一起参与一级选项的筛选，保留调用方安排的菜单顺序。
 * 分组标题只在组内还有命中项时保留；分隔线在筛选结果里没有意义，一律去掉。
 * 子菜单里的项不参与搜索，父项按自己的文字匹配，命中后仍可展开子菜单。
 */
export function filterSelectOptions<Value extends CustomSelectOptionValue>(
  options: readonly CustomSelectOption<Value>[],
  rawQuery: string,
): readonly CustomSelectOption<Value>[] {
  const query = rawQuery.trim();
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

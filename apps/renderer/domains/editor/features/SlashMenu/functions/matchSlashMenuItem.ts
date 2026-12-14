import { matchesSearchQuery } from '@linnya/renderer-ui';
import type { SlashMenuMatchCandidate } from '../definitions/slashMenuItems';

/**
 * 条目少且常按英文标识缩写插入，保留 cblk 这类跳字输入。拼音由标题和别名直接推导。
 * 标题和快捷符号显示在菜单里，按完整规则命中；标识和别名不显示，只按词首命中。
 */
export function matchSlashMenuItem(item: SlashMenuMatchCandidate, query: string): boolean {
  return matchesSearchQuery(
    [item.title, item.shortcut ?? ''],
    query,
    { subsequence: true, aliases: [item.id ?? '', ...(item.aliases ?? [])] },
  );
}

import { matchesSearchQuery } from '@linnya/renderer-ui';
import type { SlashMenuMatchCandidate } from '../definitions/slashMenuItems';

/** 条目少且常按英文标识缩写插入，保留 cblk 这类跳字输入。拼音由标题和别名直接推导。 */
export function matchSlashMenuItem(item: SlashMenuMatchCandidate, query: string): boolean {
  return matchesSearchQuery(
    [item.title, item.id ?? '', item.shortcut ?? '', ...(item.aliases ?? [])],
    query,
    { subsequence: true },
  );
}

export interface CanvasSearchTextPart {
  readonly text: string;
  readonly match: boolean;
}

/**
 * 把搜索结果的摘录按查询词切开，命中的片段单独标出。
 * 匹配口径与 shared 的 searchCanvasElements 相同：查询去掉首尾空白，按当前语言环境忽略大小写。
 */
export function splitCanvasSearchMatches(text: string, query: string): CanvasSearchTextPart[] {
  const needle = query.trim().toLocaleLowerCase(),
    haystack = text.toLocaleLowerCase();
  // 个别字符转小写后长度会变，位置对不上原文；这时整段不标，不能标错位置。
  if (!needle || haystack.length !== text.length) return text ? [{ text, match: false }] : [];
  const parts: CanvasSearchTextPart[] = [];
  let from = 0;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, from)) {
    if (at > from) parts.push({ text: text.slice(from, at), match: false });
    parts.push({ text: text.slice(at, at + needle.length), match: true });
    from = at + needle.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), match: false });
  return parts;
}

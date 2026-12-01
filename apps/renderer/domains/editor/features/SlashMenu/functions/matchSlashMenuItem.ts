export interface SlashMenuMatchCandidate {
  readonly id?: string;
  readonly title: string;
  readonly shortcut?: string;
  readonly aliases?: readonly string[];
}

const PINYIN_AND_KEYWORD_HINTS: Readonly<Record<string, readonly string[]>> = {
  heading1: ['bt', 'yijibiaoti', 'yjbt', 'h1', '#'],
  heading2: ['bt', 'erjibiaoti', 'ejbt', 'h2', '##'],
  heading3: ['bt', 'sanjibiaoti', 'sjbt', 'h3', '###'],
  heading4: ['bt', 'sijibiaoti', 'sjbt', 'h4', '####'],
  bulletList: ['lb', 'wx', 'wuxuliebiao', 'wxlb', 'ul', 'bullet'],
  orderedList: ['lb', 'yx', 'youxuliebiao', 'yxlb', 'ol', 'number'],
  quoteBlock: ['yy', 'yinyong', 'yinyongkuai', 'yyk', 'quote', 'blockquote'],
  codeBlock: ['dm', 'dmk', 'daimakuai', 'daima', 'code', 'pre', '```'],
  latexBlock: ['gs', 'gongshi', 'shuxue', 'latex', 'math', '$$'],
  horizontalRule: ['fg', 'fgx', 'fengexian', 'shuipingxian', 'hr', 'divider', '---'],
  tableBlock: ['bg', 'biaoge', 'bgk', 'table', 'tbl'],
  imageBlock: ['tp', 'tupian', 'tpk', 'image', 'img', 'pic'],
  audioBlock: ['ly', 'luyin', 'yinpin', 'audio', 'voice'],
  aiWriting: ['ai', 'xiezuo', 'xiezhu', 'aiw', 'write'],
  citation: ['yy', 'wx', 'wenxian', 'yinyong', 'cite', 'ref'],
};

function isSubsequence(needle: string, haystack: string): boolean {
  if (!needle) return true;
  let i = 0;
  for (let j = 0; j < haystack.length && i < needle.length; j += 1) {
    if (haystack[j] === needle[i]) i += 1;
  }
  return i === needle.length;
}

/**
 * 匹配斜杠菜单项：支持中英文子串、拼音首字母提示、Markdown 符号与 2 字符以上有序子序列模糊检索。
 */
export function matchSlashMenuItem(item: SlashMenuMatchCandidate, rawQuery: string): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return true;

  const id = (item.id ?? '').toLowerCase();
  const title = item.title.toLowerCase();
  if (title.includes(query) || id.includes(query)) return true;

  if (item.shortcut && item.shortcut.toLowerCase().includes(query)) return true;

  const aliases = Array.isArray(item.aliases) ? item.aliases : [];
  for (const alias of aliases) {
    if (alias.toLowerCase().includes(query)) return true;
  }

  const hints = item.id ? (PINYIN_AND_KEYWORD_HINTS[item.id] ?? []) : [];
  for (const hint of hints) {
    if (hint.toLowerCase().includes(query)) return true;
  }

  if (query.length >= 2) {
    if (id && isSubsequence(query, id)) return true;
    for (const alias of aliases) {
      if (isSubsequence(query, alias.toLowerCase())) return true;
    }
    for (const hint of hints) {
      if (/^[a-z0-9]+$/i.test(hint) && isSubsequence(query, hint.toLowerCase())) return true;
    }
  }

  return false;
}

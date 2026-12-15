export interface MarkdownInlineHardBreakNeighbor {
  readonly kind: 'text' | 'hardBreak' | 'atom';
  readonly text?: string;
}

/**
 * 判断 `hardBreak` 在当前块内能否使用 CommonMark `  \n` 表达，否则改写为 `<br>`。
 *
 * 原因：
 * - 标题、引用、列表项与表格单元格在解析器中按单行块处理，字面换行会把单块拆成多块或丢掉尾部换行；
 * - 普通段落里，块首/块尾、相邻硬换行或前邻水平空白处的 `  \n` 会被 CommonMark 吞掉空格、裁成空块或拆段。
 */
export function selectMarkdownHardBreakToken(
  blockType: string,
  siblings: readonly MarkdownInlineHardBreakNeighbor[],
  index: number,
): '  \n' | '<br>' {
  if (blockType !== 'baseBlock') return '<br>';

  let hasContentBefore = false;
  let seenImmediatePrev = false;
  for (let i = index - 1; i >= 0; i -= 1) {
    const item = siblings[i];
    if (item.kind === 'hardBreak') break;
    if (item.kind === 'atom') {
      hasContentBefore = true;
      seenImmediatePrev = true;
      break;
    }
    const raw = item.text ?? '';
    if (raw.length === 0) continue;
    const newlineIndex = raw.lastIndexOf('\n');
    const slice = newlineIndex >= 0 ? raw.slice(newlineIndex + 1) : raw;
    if (!seenImmediatePrev) {
      if (slice.length === 0) return '<br>';
      seenImmediatePrev = true;
      if (/[ \t]$/.test(slice)) return '<br>';
    }
    if (/\S/.test(slice)) {
      hasContentBefore = true;
      break;
    }
    if (newlineIndex >= 0) break;
  }
  if (!hasContentBefore) return '<br>';

  for (let i = index + 1; i < siblings.length; i += 1) {
    const item = siblings[i];
    if (item.kind === 'hardBreak') return '<br>';
    if (item.kind === 'atom') return '  \n';
    const raw = item.text ?? '';
    if (raw.length === 0) continue;
    const newlineIndex = raw.indexOf('\n');
    const slice = newlineIndex >= 0 ? raw.slice(0, newlineIndex) : raw;
    if (/\S/.test(slice)) return '  \n';
    if (newlineIndex >= 0) return '<br>';
  }
  return '<br>';
}

/**
 * 保护行首 ASCII 空白（空格 / Tab）：把每行首个空白写成数字字符引用（&#x20; / &#x09;），
 * 避免写出后再读时被当成四格缩进代码块、被前序列表容器吸收或被硬换行/列表/引用规则裁掉。
 * 仅对含非 ASCII 空白字符的行生效，纯空行保持不变。
 */
export function protectMarkdownLeadingWhitespace(text: string): string {
  return text.replace(/^([ \t])(?=[ \t]*[^ \t\r\n])/gm, ch => (ch === '\t' ? '&#x09;' : '&#x20;'));
}

/**
 * 还原列表项开头任务列表前缀（`[ ]`、`[x]`、`[X]`，后接空白）的方括号转义。
 *
 * 原因：Workspace 文档暂未拆分独立任务列表节点，列表中原本的 `- [ ] 任务` / `1. [x] 任务`
 * 经普通文本转义会变成 `- \[ \] 任务`，导致外部 Markdown 工具无法继续识别为任务列表；
 * 仅在列表项开头放行这三种前缀，普通段落里的 `[ ]` 仍保持转义。
 */
export function unescapeLeadingTaskListPrefix(text: string): string {
  return text.replace(/^\\\[([ xX])\\\](?=[ \t])/, '[$1]');
}

/**
 * 列表项正文的写出保护：先保护行首空白，再保留项首任务列表前缀不加反斜杠。
 */
export function formatListItemInlineMarkdown(text: string): string {
  return unescapeLeadingTaskListPrefix(protectMarkdownLeadingWhitespace(text));
}

/**
 * 保护普通段落（`baseBlock`）行首的所有块级语法触发前缀（空白、块公式、标题、引用、列表、分割线），
 * 供前后端序列化器共用，确保任何编辑器段落写出后再读保持块类型与原文不变。
 */
export function escapeMarkdownBlockStart(text: string): string {
  // 先转义行首（含缩进后）字面 `$$`，避免多行段落中两行 `$$` 被行内公式解析器配对；
  // 再保护行首 ASCII 空白：以 `&#x20;` / `&#x09;` 开头后既不会触发缩进代码块，也不会触发 `#`/`-` 等行首语法。
  return protectMarkdownLeadingWhitespace(text.replace(/^([ \t]*)\$\$/gm, '$1\\$\\$'))
    // 行首的字面 \[ 不能与 display math opener 冲突；实体在内联解析后仍是普通左括号。
    .replace(/^\\\[/gm, '&#91;')
    .replace(/^(#{1,6})(?=\s|$)/gm, '\\$1')
    .replace(/^>/gm, '\\>')
    .replace(/^([-+])(?=\s|$)/gm, '\\$1')
    .replace(/^(\d+)([.)])(?=\s|$)/gm, '$1\\$2')
    .replace(/^(=+|-+)(?=\s*$)/gm, '\\$1');
}

/**
 * 保护引用块正文的行首空白：
 * - 普通引用块以 ASCII 空白开头时保护首个空白；
 * - 嵌套引用文本（如 `>     code`）在内层 `>` 后紧跟 >= 4 列空白时保护首个超出空白，
 *   同时保持普通嵌套引用（如 `> 内层引用`）原样输出为 `> > 内层引用`。
 */
export function protectQuoteLeadingWhitespace(text: string): string {
  return protectMarkdownLeadingWhitespace(text).replace(
    /^((?:>[ \t]?)+)([ \t]+)(?=[^ \t\r\n>])/gm,
    (match, quotes: string, ws: string) => {
      let cols = 0;
      for (const ch of ws) {
        cols += ch === '\t' ? 4 - (cols % 4) : 1;
      }
      if (cols < 4) return match;
      const first = ws[0] === '\t' ? '&#x09;' : '&#x20;';
      return `${quotes}${first}${ws.slice(1)}`;
    },
  );
}

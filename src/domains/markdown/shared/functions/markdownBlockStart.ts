/**
 * 保护行首 ASCII 空白（空格 / Tab）：把每行首个空白写成数字字符引用（&#x20; / &#x09;），
 * 避免写出后再读时被当成四格缩进代码块、被前序列表容器吸收或被硬换行/列表/引用规则裁掉。
 * 仅对含非 ASCII 空白字符的行生效，纯空行保持不变。
 */
export function protectMarkdownLeadingWhitespace(text: string): string {
  return text.replace(/^([ \t])(?=[ \t]*[^ \t\r\n])/gm, ch => (ch === '\t' ? '&#x09;' : '&#x20;'));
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

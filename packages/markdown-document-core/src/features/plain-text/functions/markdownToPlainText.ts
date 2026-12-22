import type { Token, Tokens } from 'marked';
import { createIsolatedMarked } from '../../../functions/createIsolatedMarked';

// 只分词。没有登记正文扩展，不带编辑器和公式排版，收起的卡片、单行列表可以同步调用。
const markdown = createIsolatedMarked();

const childTokens = (token: Token): readonly Token[] | undefined => ('tokens' in token ? token.tokens : undefined);
const isList = (token: Token): token is Tokens.List => token.type === 'list';
const isTable = (token: Token): token is Tokens.Table => token.type === 'table';

/** 同一段里的加粗、链接、代码前后是连着的，不加空格。 */
function readInline(tokens: readonly Token[]): string {
  return tokens.map(token => {
    if (token.type === 'br') return ' ';
    if (token.type === 'html') return '';
    const children = childTokens(token);
    if (children) return readInline(children);
    return 'text' in token ? token.text : '';
  }).join('');
}

/** 段落、列表项、单元格之间留一个空格，不能连成一句。 */
function readBlocks(tokens: readonly Token[]): string {
  return tokens.map(token => {
    if (token.type === 'html') return '';
    if (token.type === 'code' && 'text' in token) return token.text;
    if (isList(token)) return readBlocks(token.items);
    if (isTable(token)) return [token.header, ...token.rows].flat().map(cell => readInline(cell.tokens)).join(' ');
    const isContainer = token.type === 'blockquote' || token.type === 'list_item';
    return (isContainer ? readBlocks : readInline)(childTokens(token) ?? []);
  }).join(' ');
}

/**
 * 一段 Markdown 里用户看得见的文字，合成一行，给收起的卡片和单行列表用。
 *
 * 公式和高亮、下划线这些正文扩展的写法原样留着：摘要只要认得出在说什么，不值得为此加载整套正文扩展。
 */
export function markdownToPlainText(source: string): string {
  const text = readBlocks(markdown.lexer(source)).replace(/\s+/g, ' ').trim();
  // 只有图片或 HTML 时没有可见文字，退回原文，列表里这一行才有东西可点。
  return text || source.trim();
}

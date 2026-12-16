import { isRecord } from '@linnya/foundation';
import { parseMarkdownToBlocksInNodeSync } from './parserAdapterNode';

/** 全文写入带有块类型。直接提交的单块 Markdown 仍由正式解析器判断。 */
export function isMarkdownHtmlBlock(markdown: string, blockType?: unknown): boolean {
  if (blockType === 'html') return true;
  if (!markdown.includes('<')) return false;
  const [event, next] = parseMarkdownToBlocksInNodeSync(markdown);
  return !next && event?.block_type === 'HtmlBlock';
}

/**
 * 仅在失去节点边界的整篇 Markdown 上使用。按 WASM 给出的偏移切分，避免代码示例与
 * 后续源码同文时保护错段。先按原文分块再取窗口，否则从 HTML 中间起读会丢失起始标签。
 */
export function projectOutsideMarkdownHtml(
  markdown: string,
  project: (body: string) => string,
  projectHtml: (source: string) => string = source => source,
): string {
  if (!markdown.includes('<')) return project(markdown);
  const parts: string[] = [];
  let cursor = 0;
  for (const event of parseMarkdownToBlocksInNodeSync(markdown)) {
    if (event.block_type !== 'HtmlBlock') continue;
    const source = event.raw_content_fallback;
    const start = isRecord(event.attrs) ? event.attrs.sourceStart : null;
    if (typeof start !== 'number' || typeof source !== 'string') throw new Error('HTML 块缺少原始范围。');
    parts.push(project(markdown.slice(cursor, start)), projectHtml(source));
    cursor = start + source.length;
  }
  parts.push(project(markdown.slice(cursor)));
  return parts.join('');
}

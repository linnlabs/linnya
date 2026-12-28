import { parseMarkdownToBlocksInNodeSync } from '../../normalization';

/** 规范批注由序列化写出：标记、一行 JSON、结尾各占一行；在列表项里每行多出缩进。 */
const CANONICAL_ANNOTATION_COMMENT = /<!-- linnya-annotation:v1\n[ \t]*(\{.*\})[ \t]*\n[ \t]*-->/gu;

/**
 * 全文里规范批注注释的位置。批注记着原文和前后文，按原文找字时要能把它们和正文分开。
 *
 * 代码块、HTML 块里照抄的注释样子一模一样，只有解析器分得清，所以按解析结果的先后逐条对应。
 * 对不上的留作正文：宁可多要一点上下文，也不能把正文当成批注跳过。
 */
export function locateMarkdownAnnotationComments(
  markdown: string,
): readonly { readonly start: number; readonly end: number }[] {
  const written = [...markdown.matchAll(CANONICAL_ANNOTATION_COMMENT)];
  if (written.length === 0) return [];
  const parsed = parseMarkdownToBlocksInNodeSync(markdown).flatMap(event => {
    const isAnnotation = event.block_type === 'HtmlComment';
    const raw = event.raw_content_fallback;
    return typeof raw !== 'string' ? [] : [...raw.matchAll(CANONICAL_ANNOTATION_COMMENT)]
      .map(match => ({ payload: match[1], isAnnotation }));
  });
  let cursor = 0;
  return written.flatMap(match => {
    const index = parsed.findIndex((item, position) => position >= cursor && item.payload === match[1]);
    if (index === -1) return [];
    cursor = index + 1;
    return parsed[index].isAnnotation ? [{ start: match.index, end: match.index + match[0].length }] : [];
  });
}

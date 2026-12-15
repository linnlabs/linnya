import { canUseMarkdownEmphasis } from './canUseMarkdownEmphasis.js';

const SYNTAX = {
  bold: ['**', 'strong'],
  italic: ['*', 'em'],
  strike: ['~~', 'del'],
} as const;

/** 只在 Markdown 分隔符不能配对时使用成对行内标签，避免添空格改变原文。 */
export function wrapMarkdownEmphasis(
  kind: keyof typeof SYNTAX, body: string, before: string, after: string,
): string {
  const [delimiter, tag] = SYNTAX[kind];
  return canUseMarkdownEmphasis(delimiter, body, before, after)
    ? `${delimiter}${body}${delimiter}`
    : `<${tag}>${body}</${tag}>`;
}

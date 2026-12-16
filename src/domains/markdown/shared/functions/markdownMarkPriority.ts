/**
 * Markdown 行内语法标记的默认嵌套优先级（数字越小越靠外）。
 *
 * 原因：CommonMark 中行内代码（反引号）会关闭内部所有 Markdown 语法解析，
 * 因此行内代码必须在最内层。等长时链接在外，强调完整覆盖链接和邻文时由 renderMarkdownInlineSegments 把强调放在外层。
 * 修订、颜色、高亮等不产出 Markdown 语法的 mark 不在此表中，不影响嵌套顺序。
 * 前后端序列化器共用此定义，与 ProseMirror schema 的 mark 注册顺序解耦。
 */
export const MARKDOWN_INLINE_MARK_PRIORITY = {
  link: 0,
  bold: 10,
  italic: 20,
  strike: 30,
  code: 40,
} as const satisfies Readonly<Record<string, number>>;

export type MarkdownSyntaxMarkName = keyof typeof MARKDOWN_INLINE_MARK_PRIORITY;

export function getMarkdownInlineMarkPriority(markType: string): number | null {
  if (Object.prototype.hasOwnProperty.call(MARKDOWN_INLINE_MARK_PRIORITY, markType)) {
    return MARKDOWN_INLINE_MARK_PRIORITY[markType as MarkdownSyntaxMarkName];
  }
  return null;
}

export function compareMarkdownInlineMarkPriority(leftType: string, rightType: string): number {
  const left = getMarkdownInlineMarkPriority(leftType);
  const right = getMarkdownInlineMarkPriority(rightType);
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return left - right;
}

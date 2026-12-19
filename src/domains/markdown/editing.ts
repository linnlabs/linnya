/** Markdown 编辑保真的浏览器安全公开入口；不得引入数据库、导入器或 Host。 */
export { preserveUserPresentation } from './features/edit-preservation/functions/preserveUserPresentation';
export { pendingListAttributes } from './features/pending-revisions/functions/pendingListAttributes';
export { assertProseMirrorJsonMatchesSchema } from './features/normalization/functions/assertProseMirrorJsonMatchesSchema';
export { escapePipeTableCell, hasUnescapedPipe, splitPipeTableRow } from './shared/functions/pipeTableRow';
export {
  createMarkdownListLayout,
  indentMarkdownListComment,
  indentMarkdownListContinuation,
  markdownListItem,
  type MarkdownListLayout,
} from './shared/functions/markdownListLayout';
export {
  escapeMarkdownBlockStart,
  formatListItemInlineMarkdown,
  protectMarkdownLeadingWhitespace,
  protectQuoteLeadingWhitespace,
  selectMarkdownHardBreakToken,
  unescapeLeadingTaskListPrefix,
  type MarkdownInlineHardBreakNeighbor,
} from './shared/functions/markdownBlockStart';
export {
  MARKDOWN_INLINE_MARK_PRIORITY,
  compareMarkdownInlineMarkPriority,
  getMarkdownInlineMarkPriority,
  type MarkdownSyntaxMarkName,
} from './shared/functions/markdownMarkPriority';
export {
  markdownInlineWrappers,
  renderMarkdownInlineSegments,
  type MarkdownInlineSegment,
} from './shared/functions/renderMarkdownInlineSegments';

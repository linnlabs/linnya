/**
 * 放行内内容的块：schema 里 content 为 inline* 的节点。代码块是 text*，里面是代码，不算在内。
 * 引用前后文、“可能提及”和评论的文字定位都按它取文字；schema 新增放行内内容的块时要加到这里，
 * 否则那种块里的引用没有前后文、写到的名字找不到，也不能只评论其中几个字。
 */
export const WORKSPACE_INLINE_BLOCK_TYPES: ReadonlySet<string> = new Set([
  'baseBlock', 'headingBlock', 'listItemBlock', 'quoteBlock', 'tableCellContentBlock',
]);

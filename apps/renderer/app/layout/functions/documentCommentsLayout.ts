/** 右侧评论列表这一列的宽度，含卡片右侧的 12px 间距（与 DocumentPane.css 中的 `--document-comments-panel-width` 保持一致）。 */
export const DOCUMENT_COMMENTS_PANEL_WIDTH = 356;

/** 并排摆放时正文区最少保留宽度，低于该值时列表改为浮层覆盖在右侧。 */
export const DOCUMENT_COMMENTS_MIN_BODY_WIDTH = 480;

/** 顶栏评论按钮数字角标的显示上限，超出显示 `99+`。 */
export const COMMENT_COUNT_BADGE_CAP = 99;

/** 根据 DocumentPane 自身实测宽度判断右侧评论列表是否应以浮层盖在正文右侧。 */
export function shouldOverlayDocumentCommentsPanel(paneWidth: number): boolean {
  if (paneWidth <= 0) return false;
  return paneWidth - DOCUMENT_COMMENTS_PANEL_WIDTH < DOCUMENT_COMMENTS_MIN_BODY_WIDTH;
}

/** 格式化顶栏评论入口的未解决数量：0 时为空字符串（只显示图标），超过 99 显示 `99+`。 */
export function formatCommentCountBadge(unresolvedCount: number): string {
  if (unresolvedCount <= 0) return '';
  if (unresolvedCount > COMMENT_COUNT_BADGE_CAP) return `${COMMENT_COUNT_BADGE_CAP}+`;
  return String(unresolvedCount);
}

/** 右侧评论列表固定宽度（与 CommentList 保持一致）。 */
export const DOCUMENT_COMMENTS_PANEL_WIDTH = 344;

/** 并排摆放时正文区最少保留宽度，低于该值时列表改为浮层覆盖在右侧。 */
export const DOCUMENT_COMMENTS_MIN_BODY_WIDTH = 480;

/** 顶栏评论按钮数字角标的显示上限，超出显示 `99+`。 */
export const COMMENT_COUNT_BADGE_CAP = 99;

/** 根据 DocumentPane 自身实测宽度判断右侧评论列表是否应以浮层盖在正文右侧。 */
export function shouldOverlayDocumentCommentsPanel(paneWidth: number): boolean {
  if (!Number.isFinite(paneWidth) || paneWidth <= 0) return false;
  return paneWidth - DOCUMENT_COMMENTS_PANEL_WIDTH < DOCUMENT_COMMENTS_MIN_BODY_WIDTH;
}

/** 格式化顶栏评论入口的未解决数量：0 时为空字符串（只显示图标），超过 99 显示 `99+`。 */
export function formatCommentCountBadge(unresolvedCount: number): string {
  if (!Number.isFinite(unresolvedCount) || unresolvedCount <= 0) return '';
  if (unresolvedCount > COMMENT_COUNT_BADGE_CAP) return `${COMMENT_COUNT_BADGE_CAP}+`;
  return String(Math.floor(unresolvedCount));
}

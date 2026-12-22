import { describe, expect, it } from 'vitest';
import {
  DOCUMENT_COMMENTS_MIN_BODY_WIDTH,
  DOCUMENT_COMMENTS_PANEL_WIDTH,
  formatCommentCountBadge,
  shouldOverlayDocumentCommentsPanel,
} from './documentCommentsLayout';

describe('documentCommentsLayout', () => {
  it('窄窗格剩余正文不足 480px 时返回浮层模式，够宽时并排', () => {
    const threshold = DOCUMENT_COMMENTS_PANEL_WIDTH + DOCUMENT_COMMENTS_MIN_BODY_WIDTH;
    expect(shouldOverlayDocumentCommentsPanel(0)).toBe(false);
    expect(shouldOverlayDocumentCommentsPanel(threshold - 1)).toBe(true);
    expect(shouldOverlayDocumentCommentsPanel(threshold)).toBe(false);
    expect(shouldOverlayDocumentCommentsPanel(1200)).toBe(false);
  });

  it('顶栏未解决数量 0 不显示数字，1–99 原样显示，超过 99 显示 99+', () => {
    expect(formatCommentCountBadge(0)).toBe('');
    expect(formatCommentCountBadge(-2)).toBe('');
    expect(formatCommentCountBadge(1)).toBe('1');
    expect(formatCommentCountBadge(9)).toBe('9');
    expect(formatCommentCountBadge(99)).toBe('99');
    expect(formatCommentCountBadge(100)).toBe('99+');
    expect(formatCommentCountBadge(256)).toBe('99+');
  });
});

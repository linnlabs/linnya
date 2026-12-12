import { describe, expect, it } from 'vitest';
import { FLOATING_NOTICE_GAP, floatingNoticeLift, type FloatingOverlayRect } from './floatingNoticeLift';

// 坐标取自探针实测：表格区底部在 y=832，审阅条贴左下，提示条贴右下。
const reviewBar: FloatingOverlayRect = { left: 272, right: 746, top: 822, bottom: 862 };

function noticeAt(left: number, right: number, lift: number): FloatingOverlayRect {
  // 不上移时提示条占 y=782–826；上移 lift 像素后整体往上。
  return { left, right, top: 782 - lift, bottom: 826 - lift };
}

describe('表格底部提示条与 Agent 审阅条的排布', () => {
  it('表格区够宽时两者并排，提示条不动', () => {
    expect(floatingNoticeLift(reviewBar, noticeAt(900, 1380, 0), 0)).toBe(0);
  });

  it('表格区窄时提示条抬到审阅条上方，留出间距且重新测量结果不变', () => {
    const lift = floatingNoticeLift(reviewBar, noticeAt(545, 1025, 0), 0);
    const lifted = noticeAt(545, 1025, lift);
    expect(lifted.bottom).toBe(reviewBar.top - FLOATING_NOTICE_GAP);
    // 抬起后再量一次得到同一个上移量，不会来回跳。
    expect(floatingNoticeLift(reviewBar, lifted, lift)).toBe(lift);
  });

  it('审阅条展开改动列表变高时，提示条跟着抬到列表上方', () => {
    const expanded: FloatingOverlayRect = { ...reviewBar, top: 600 };
    const lift = floatingNoticeLift(expanded, noticeAt(545, 1025, 0), 0);
    expect(noticeAt(545, 1025, lift).bottom).toBe(600 - FLOATING_NOTICE_GAP);
  });

  it('审阅完成或提示条关掉后恢复原位', () => {
    expect(floatingNoticeLift(null, noticeAt(545, 1025, 60), 60)).toBe(0);
    expect(floatingNoticeLift(reviewBar, null, 60)).toBe(0);
  });

  it('间距刚好放得下时仍并排', () => {
    const left = reviewBar.right + FLOATING_NOTICE_GAP;
    expect(floatingNoticeLift(reviewBar, noticeAt(left, left + 300, 0), 0)).toBe(0);
    expect(floatingNoticeLift(reviewBar, noticeAt(left - 1, left + 299, 0), 0)).toBeGreaterThan(0);
  });
});

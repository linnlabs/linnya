/** 浮层在视口里的位置（getBoundingClientRect 的四条边，单位 CSS 像素）。 */
export interface FloatingOverlayRect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** 提示条与审阅条之间至少留出的距离（与 --space-2 一致）。 */
export const FLOATING_NOTICE_GAP = 8;

/**
 * 表格底部同时有 Agent 审阅条（左下）和提示条（右下）时，提示条要上移多少。
 *
 * 两者在水平方向放得开就并排，返回 0；放不开时把提示条整体抬到审阅条（含展开的改动列表）上方，
 * 两者都完整可点。不靠缩小或截断任一方解决。
 *
 * 判断只用水平位置：提示条的宽度由文字和自身最大宽度决定，审阅条的宽度由内容决定，都不随上移变化，
 * 所以抬起后重新测量得到同一个结果，不会来回跳。量到的提示条已经带着当前上移量 currentLift，
 * 先加回去得到它不上移时的底边，再按审阅条顶边算出需要的上移量。
 */
export function floatingNoticeLift(
  review: FloatingOverlayRect | null,
  notice: FloatingOverlayRect | null,
  currentLift: number,
  gap: number = FLOATING_NOTICE_GAP
): number {
  if (!review || !notice) return 0;
  if (review.right + gap <= notice.left) return 0;
  const restingBottom = notice.bottom + currentLift;
  return Math.max(0, Math.ceil(restingBottom - review.top + gap));
}

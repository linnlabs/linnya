import { onBeforeUnmount } from 'vue';

/** 每组当前有几条分隔线正被指着或键盘聚焦。 */
const engagedCounts = new Map<string, number>();

/**
 * 同一条物理分割线由 Header 与 WorkspaceStage 各画一段，交互反馈要同步，所以状态挂在 body 的类名上
 * （与拖动时的 `<组名>-resizing` 同一做法），样式见 PaneDivider.css。
 *
 * 不能改回 `body:has(...)`：Chromium 对以 body 为锚点的 :has，会在页面里任何一次节点增删时，
 * 把所有 :has 规则涉及的后代（正文块、表格单元格等）全部重新计算样式。
 * 实测挂着一篇 5000 块的预览时，每次增删节点要多花约 20 毫秒。
 */
export function usePaneDividerGroupFeedback(readGroup: () => string | undefined) {
  let hovered = false,
    focused = false,
    engaged = false;
  const sync = () => {
    const group = readGroup(),
      next = hovered || focused;
    if (!group || next === engaged) return;
    engaged = next;
    const count = (engagedCounts.get(group) ?? 0) + (next ? 1 : -1);
    engagedCounts.set(group, count);
    document.body.classList.toggle(`${group}-engaged`, count > 0);
  };
  onBeforeUnmount(() => {
    hovered = false;
    focused = false;
    sync();
  });
  return {
    setHovered(value: boolean) {
      hovered = value;
      sync();
    },
    setFocused(value: boolean) {
      focused = value;
      sync();
    },
  };
}

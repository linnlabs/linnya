import { nextTick, onBeforeUnmount, onMounted, type Ref } from 'vue';
import { useLayoutStore } from '../store/layoutStore';

function readObservedWidth(entry: ResizeObserverEntry): number {
  const borderBox = Array.isArray(entry.borderBoxSize)
    ? entry.borderBoxSize[0]
    : entry.borderBoxSize;
  if (borderBox && Number.isFinite(borderBox.inlineSize)) {
    return borderBox.inlineSize;
  }
  const contentBox = Array.isArray(entry.contentBoxSize)
    ? entry.contentBoxSize[0]
    : entry.contentBoxSize;
  if (contentBox && Number.isFinite(contentBox.inlineSize)) {
    return contentBox.inlineSize;
  }
  return entry.contentRect.width;
}

/**
 * 实测 WorkspaceStage 宽度，覆盖侧栏过渡动画和窗口缩放期间的每一帧。
 * Header 不能自行推算内容区宽度，否则会与正在动画中的真实分割线错位；
 * 回调内直接消费 ResizeObserverEntry 尺寸，避免每帧同步触发 getBoundingClientRect() 强制布局。
 */
export function useWorkspaceStageMeasurement(stageRef: Ref<HTMLElement | null>): void {
  const layoutStore = useLayoutStore();
  let observer: ResizeObserver | null = null;

  onMounted(async () => {
    await nextTick();
    const element = stageRef.value;
    if (!element) {
      layoutStore.setWorkspaceStageWidth(0);
      return;
    }
    layoutStore.setWorkspaceStageWidth(element.getBoundingClientRect().width);
    observer = new ResizeObserver((entries) => {
      const latest = entries[entries.length - 1];
      if (!latest) return;
      layoutStore.setWorkspaceStageWidth(readObservedWidth(latest));
    });
    observer.observe(element);
  });

  onBeforeUnmount(() => {
    observer?.disconnect();
    observer = null;
    layoutStore.setWorkspaceStageWidth(0);
  });
}

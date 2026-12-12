/**
 * 侧边栏动画事件管理 composable
 * 
 * 职责：
 * - 监听侧边栏可见性和宽度变化
 * - 发送动画开始/结束事件
 * - 维护 layoutStore.sidebarTransitionActive（只覆盖 CSS 过渡，不含拖拽）
 */

import { computed, nextTick, onUnmounted, watch } from 'vue';
import { useTimer } from '@linnya/renderer-ui';
import { useUIStore } from '@/shared/stores/ui';
import { useLayoutStore } from '../store/layoutStore';

/** 侧边栏动画开始事件详情 */
interface SidebarAnimStartDetail {
  reason: 'sidebar-visible' | 'sidebar-width';
}

/** 侧边栏动画结束事件详情 */
interface SidebarAnimEndDetail {
  propertyName: string;
}

/** 极端情况下（元素隐藏或零时长未派发 transitionend）的兜底收尾时间，略长于 --duration-long(300ms)。 */
const SIDEBAR_TRANSITION_FALLBACK_MS = 450;

function hasRunningMarginTransition(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.getAnimations().some((animation) => (
    animation instanceof CSSTransition
    && animation.transitionProperty === 'margin-left'
    && animation.playState === 'running'
  ));
}

/**
 * 侧边栏动画事件 composable
 * 
 * 自动监听侧边栏状态变化并发送相应事件
 */
export function useSidebarAnimationEvents() {
  const uiStore = useUIStore();
  const layoutStore = useLayoutStore();
  const fallbackEndTimer = useTimer();
  let transitionActive = false;
  let scheduledEndRevision = 0;

  const dispatchSidebarAnimEnd = () => {
    fallbackEndTimer.cancel();
    layoutStore.setSidebarTransitionActive(false);
    if (!transitionActive) return;
    transitionActive = false;
    window.dispatchEvent(
      new CustomEvent<SidebarAnimEndDetail>('sidebar-anim-end', {
        detail: { propertyName: 'margin-left' },
      }),
    );
  };

  /**
   * 发送侧边栏动画开始事件
   */
  const dispatchSidebarAnimStart = (
    reason: SidebarAnimStartDetail['reason'],
    options: { cssTransition: boolean },
  ) => {
    if (options.cssTransition) {
      layoutStore.setSidebarTransitionActive(true);
      const revision = ++scheduledEndRevision;
      fallbackEndTimer.start(() => {
        if (revision === scheduledEndRevision) {
          dispatchSidebarAnimEnd();
        }
      }, SIDEBAR_TRANSITION_FALLBACK_MS);
    }
    // 一次连续拖动只有一轮布局事务；逐帧结束会让 Editor 反复执行最终测量。
    if (transitionActive) return;
    transitionActive = true;
    window.dispatchEvent(
      new CustomEvent<SidebarAnimStartDetail>('sidebar-anim-start', { 
        detail: { reason } 
      })
    );
  };

  /**
   * 处理侧边栏过渡结束事件
   * 用于监听 content-area 的 margin 过渡结束
   */
  const emitSidebarTransitionEnd = (event: TransitionEvent) => {
    if (event.propertyName !== 'margin-left') return;
    // 过渡没走完又点一次：浏览器用新过渡接替旧过渡，并对旧的派发 transitioncancel。新过渡还在跑，事务不能在这里结束，
    // 否则 Header 与右栏的二次过渡被提前放开，反向时 Header 会落后约 60px、用约 250ms 慢慢追上。
    if (event.type === 'transitioncancel' && hasRunningMarginTransition(event.currentTarget)) return;
    scheduledEndRevision += 1;
    dispatchSidebarAnimEnd();
  };

  watch(
    [() => uiStore.sidebarVisible, () => uiStore.sidebarWidth, () => uiStore.sidebarResizing],
    ([visible, width, resizing], [previousVisible, previousWidth, wasResizing]) => {
      if (resizing) {
        fallbackEndTimer.cancel();
        layoutStore.setSidebarTransitionActive(false);
        if (!wasResizing) dispatchSidebarAnimStart('sidebar-width', { cssTransition: false });
        return;
      }
      if (wasResizing) {
        const revision = ++scheduledEndRevision;
        // 最终宽度和拖动态同批提交；等 DOM 更新后结束，不能在最后一帧重新开启事务。
        void nextTick(() => {
          if (revision === scheduledEndRevision) dispatchSidebarAnimEnd();
        });
        return;
      }
      const occupiedWidth = visible ? width : 0;
      const previousOccupiedWidth = previousVisible ? previousWidth : 0;
      if (occupiedWidth === previousOccupiedWidth) return;

      if (visible !== previousVisible) {
        dispatchSidebarAnimStart('sidebar-visible', { cssTransition: true });
      } else if (width !== previousWidth) {
        dispatchSidebarAnimStart('sidebar-width', { cssTransition: true });
      }
    },
    { flush: 'sync' },
  );

  onUnmounted(() => {
    fallbackEndTimer.cancel();
    scheduledEndRevision += 1;
    layoutStore.setSidebarTransitionActive(false);
    transitionActive = false;
  });

  return {
    isSidebarAnimating: computed(() => layoutStore.sidebarTransitionActive),
    dispatchSidebarAnimStart: (reason: SidebarAnimStartDetail['reason']) => (
      dispatchSidebarAnimStart(reason, { cssTransition: false })
    ),
    emitSidebarTransitionEnd,
  };
}

import { nextTick, onBeforeUnmount, watch, type Ref } from 'vue';
import { useUIStore } from '@/shared/stores/ui';
import { ROOT_BLOCK_DOM_CLASSES } from '@/domains/editor/shared/rootBlockDomContract';
import { useLayoutStore } from '../store/layoutStore';
import {
  computeEndpointSurfaceOffset,
  computeEndpointSurfaceWidth,
  resolveSidebarToggleBodyLayout,
} from '../functions/sidebarToggleEndpointLayout';

/** 一次端点布局：被固定宽度的正文，以及跟随 margin 过渡归零的补偿位移。 */
interface EndpointLayoutSession {
  readonly surface: HTMLElement;
  readonly correction: Animation;
}

/** `.content-area` 上驱动侧栏收放的 margin 过渡；终态没有变化或过渡被禁用时没有。 */
function findMarginTransition(contentArea: HTMLElement): CSSTransition | null {
  for (const animation of contentArea.getAnimations()) {
    if (animation instanceof CSSTransition && animation.transitionProperty === 'margin-left') return animation;
  }
  return null;
}

/**
 * 点按钮收放左侧栏时的端点布局（规则见 functions/sidebarToggleEndpointLayout.ts）。
 *
 * 时序：侧栏可见性改变的同步 watcher 里 DOM 还停在收放前，先记下阅读列此刻在屏幕上的左缘；
 * Vue 提交 DOM 后（margin 过渡已从当前值起跑），把正文固定为终态宽度、只排版这一次，
 * 再给正文加一段 translate 补偿，时长、延迟与缓动照抄那条 margin 过渡，两者同一帧起跑、同时归零。
 * 过渡结束（`sidebar-anim-end`）时解除固定；此时宽度与自然宽度相同，不会再换行。
 *
 * 快速反向：再点一次时，起点读的是“看到的位置”（含正在进行的补偿），终点按新方向重新固定，
 * 所以正文从当前看到的位置接着走，不会跳回。分割条拖拽不改可见性，不进入这里。
 */
export function useSidebarToggleEndpointLayout(contentArea: Readonly<Ref<HTMLElement | null>>) {
  const uiStore = useUIStore();
  const layoutStore = useLayoutStore();
  let session: EndpointLayoutSession | null = null;

  const release = () => {
    if (!session) return;
    session.correction.cancel();
    session.surface.style.removeProperty('width');
    session = null;
  };

  const start = (
    area: HTMLElement,
    paneBody: HTMLElement,
    surface: HTMLElement,
    anchor: HTMLElement,
    anchorVisibleLeft: number,
    toSidebarWidth: number,
  ) => {
    const transition = findMarginTransition(area);
    if (!transition?.effect) {
      // 没有过渡（例如外壳 margin 没变）就没有中间态，直接按终态实时布局。
      release();
      return;
    }
    // 先量外壳再动正文：主体宽度和 content-area 左缘与正文宽度无关，这次排版不碰正文；
    // 若先撤掉上一段固定，正文会按半路宽度多换行一次。
    const width = computeEndpointSurfaceWidth({
      paneBodyWidth: paneBody.getBoundingClientRect().width,
      contentAreaLeft: area.getBoundingClientRect().left,
      toSidebarWidth,
    });
    release();
    surface.style.width = `${width}px`;
    // 这一次读取触发整段过渡里唯一一次正文换行。
    const offset = computeEndpointSurfaceOffset({
      anchorVisibleLeft,
      anchorLayoutLeft: anchor.getBoundingClientRect().left,
    });
    const timing = transition.effect.getTiming();
    const correction = surface.animate(
      [{ translate: `${offset}px 0` }, { translate: '0 0' }],
      { duration: timing.duration, delay: timing.delay, easing: timing.easing },
    );
    session = { surface, correction };
    // 两段动画同一任务里创建，通常同一帧起跑；但正文第一次做补偿时要新建合成层，补偿会晚 margin 一帧起跑，
    // 实测阅读列偏出约 7px。两者都起跑后把补偿的起跑时间对齐到 margin 过渡（此时进度还很小，对齐的跳动不到 1px）。
    // 被反向或收尾取消时 ready 会拒绝，那时已没有要对齐的动画。
    void Promise.all([transition.ready, correction.ready]).then(() => {
      if (session?.correction === correction) correction.startTime = transition.startTime;
    }, () => undefined);
  };

  watch(
    () => uiStore.sidebarVisible,
    (visible, wasVisible) => {
      const area = contentArea.value;
      const toSidebarWidth = visible ? uiStore.sidebarWidth : 0;
      const layout = area
        ? resolveSidebarToggleBodyLayout({
          layoutState: layoutStore.state,
          viewportWidth: window.innerWidth,
          fromSidebarWidth: wasVisible ? uiStore.sidebarWidth : 0,
          toSidebarWidth,
        })
        : 'live';
      const paneBody = layout === 'endpoint' ? area?.querySelector<HTMLElement>('.document-pane__body') : null;
      const surface = paneBody?.querySelector<HTMLElement>(':scope > .document-surface');
      const anchor = surface?.querySelector<HTMLElement>(`.${ROOT_BLOCK_DOM_CLASSES.body}`);
      if (!area || !paneBody || !surface || !anchor) {
        release();
        return;
      }
      // DOM 还是收放前的样子且布局干净：这次读取不额外排版，读到的是眼睛此刻看到的阅读列左缘。
      const anchorVisibleLeft = anchor.getBoundingClientRect().left;
      void nextTick(() => start(area, paneBody, surface, anchor, anchorVisibleLeft, toSidebarWidth));
    },
    { flush: 'sync' },
  );

  window.addEventListener('sidebar-anim-end', release);
  onBeforeUnmount(() => {
    window.removeEventListener('sidebar-anim-end', release);
    release();
  });
}

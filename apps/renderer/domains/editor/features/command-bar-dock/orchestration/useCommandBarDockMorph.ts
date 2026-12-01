import { onBeforeUnmount, watch, type Ref } from 'vue';
import {
  buildDockTravelFrames,
  parseCssDurationMs,
  shouldRunDockMorph,
  toDockRect,
  type DockChrome,
  type DockMorphTiming,
  type DockRect,
} from '../functions/commandBarDockMorph';

export interface CommandBarDockTargets {
  /** 表面挂在这里，矩形也相对它计算；格式栏与胶囊都在它里面绝对定位。 */
  readonly container: Ref<HTMLElement | null>;
  /** 展开态带底色与阴影的格式栏表面。 */
  readonly bar: () => HTMLElement | null;
  /** 收起态的胶囊。 */
  readonly pill: () => HTMLElement | null;
  readonly expanded: () => boolean;
}

interface DockOrigin {
  readonly rect: DockRect;
  readonly chrome: DockChrome;
  /** 旧元素的内容快照，只用来在表面里淡出，不可交互。 */
  readonly snapshot: HTMLElement;
}

interface RunningMorph {
  /** 立即结束：新元素直接显示，表面移除。再次切换或组件卸载时调用。 */
  settle(): void;
}

const SURFACE_CLASS = 'command-bar-dock-morph';

/**
 * 格式栏收起、展开时的变形动画。只观察“是否展开”这一个状态，不管是谁改的
 * （格式栏末尾按钮、胶囊、设置页开关），所以按钮本身仍只调用 store action。
 *
 * 时序：状态切换前（pre flush）旧元素还在 DOM 里，记下它的位置、外观和内容快照；
 * 切换后（post flush，浏览器绘制之前）把新元素藏起来，量出它的位置并给它的内容也做一份快照。
 * 表面从旧位置滑到新位置，旧内容一开始淡出、新内容在快到位时淡入；到位后换成真元素。
 */
export function useCommandBarDockMorph(targets: CommandBarDockTargets): void {
  let origin: DockOrigin | null = null;
  let running: RunningMorph | null = null;

  watch(targets.expanded, (expanded) => {
    running?.settle();
    running = null;
    origin = null;
    const container = targets.container.value;
    // 回调里拿到的是新值，旧元素是相反的那个。
    const source = expanded ? targets.pill() : targets.bar();
    if (!container || !source || !shouldRunDockMorph(readDockMorphTiming(container))) return;
    origin = {
      rect: toDockRect(source.getBoundingClientRect(), container.getBoundingClientRect()),
      chrome: readDockChrome(source),
      snapshot: createInertSnapshot(source),
    };
  }, { flush: 'pre' });

  watch(targets.expanded, (expanded) => {
    const start = origin;
    origin = null;
    const container = targets.container.value;
    const target = expanded ? targets.bar() : targets.pill();
    if (!start || !container || !target) return;
    running = runDockMorph(container, start, target, readDockMorphTiming(container));
  }, { flush: 'post' });

  onBeforeUnmount(() => running?.settle());
}

function runDockMorph(
  container: HTMLElement,
  start: DockOrigin,
  target: HTMLElement,
  timing: DockMorphTiming,
): RunningMorph {
  // 新元素在本帧绘制前就藏起来，避免先闪一下终态；它仍参与布局，量得到最终位置。
  target.style.visibility = 'hidden';
  const end = {
    rect: toDockRect(target.getBoundingClientRect(), container.getBoundingClientRect()),
    chrome: readDockChrome(target),
  };
  const incoming = createInertSnapshot(target);
  const surface = document.createElement('div');
  surface.className = SURFACE_CLASS;
  surface.setAttribute('aria-hidden', 'true');
  surface.style.backgroundColor = start.chrome.backgroundColor;
  surface.style.boxShadow = start.chrome.boxShadow;
  surface.append(start.snapshot, incoming);
  container.append(surface);

  const travel = surface.animate(buildDockTravelFrames(start, end), {
    duration: timing.travelMs,
    easing: timing.travelEasing,
    fill: 'forwards',
  });
  // 两份内容都在外框里居中，接力交叉淡化：旧内容一开始淡出，淡完接着淡入新内容。
  // 标准缓动前半程就走完大半距离，若等到最后才淡入，外框会空着滑一段。
  start.snapshot.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: timing.fadeOutMs,
    easing: timing.fadeOutEasing,
    fill: 'forwards',
  });
  incoming.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: timing.fadeInMs,
    delay: timing.fadeOutMs,
    easing: timing.fadeInEasing,
    fill: 'both',
  });

  let settled = false;
  const settle = () => {
    if (settled) return;
    settled = true;
    travel.cancel();
    surface.remove();
    target.style.visibility = '';
  };
  // 表面终态与新元素外观、内容完全一致，直接换成真元素；被 settle() 提前取消时 finished 会拒绝，无需处理。
  travel.finished.then(settle, () => undefined);
  return { settle };
}

function readDockMorphTiming(container: HTMLElement): DockMorphTiming {
  const style = getComputedStyle(container);
  const token = (name: string) => style.getPropertyValue(name).trim();
  return {
    travelMs: parseCssDurationMs(token('--duration-long')),
    travelEasing: token('--ease-standard'),
    fadeOutMs: parseCssDurationMs(token('--duration-micro')),
    fadeOutEasing: token('--ease-exit'),
    fadeInMs: parseCssDurationMs(token('--duration-short')),
    fadeInEasing: token('--ease-enter'),
  };
}

function readDockChrome(element: HTMLElement): DockChrome {
  const style = getComputedStyle(element);
  return {
    backgroundColor: style.backgroundColor,
    boxShadow: style.boxShadow,
    borderRadius: Number.parseFloat(style.borderTopLeftRadius),
  };
}

/**
 * 内容快照：保留排版类名，去掉外观与交互，固定成元素自身的尺寸，并在外框里居中——
 * 外框变宽变窄时内容从中间向两侧露出或收起，而不是被一侧截断。
 */
function createInertSnapshot(source: HTMLElement): HTMLElement {
  const snapshot = source.cloneNode(true);
  if (!(snapshot instanceof HTMLElement)) throw new Error('格式栏快照不是元素');
  const rect = source.getBoundingClientRect();
  snapshot.removeAttribute('id');
  snapshot.setAttribute('inert', '');
  Object.assign(snapshot.style, {
    position: 'absolute',
    left: '50%',
    top: '50%',
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    margin: '0',
    transform: 'translate(-50%, -50%)',
    background: 'transparent',
    boxShadow: 'none',
    visibility: 'visible',
  });
  return snapshot;
}

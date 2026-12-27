import { subscribeWorkbenchChanged } from '../adapters/workbenchClient';
import { refreshWorkbench, refreshWorkbenchSummary } from './refreshWorkbench';
import { refreshWorkbenchBatch } from './workbenchBatch';

/** 正在显示工作台的页面数；为 0 时不为只影响页面内容的变化触发读取。 */
let viewers = 0;

function isBeingViewed(): boolean {
  return viewers > 0 && document.visibilityState === 'visible';
}

/** 只影响页面上看到的内容（正在做哪一步、进展摘录、产出时间）时用它；没人看就不读。 */
export function refreshWorkbenchIfViewed(): void {
  if (isBeingViewed()) void refreshWorkbench();
}

/**
 * 工作台数据的生命周期。侧栏角标一直可见，所以“需要你”的变化随时重读；
 * 工具换步只影响页面上的“正在做什么”，没人看时不读。
 */
export function startWorkbenchLifecycle(): () => void {
  const unsubscribe = subscribeWorkbenchChanged(stepOnly => {
    if (!stepOnly) {
      void refreshWorkbench();
      void refreshWorkbenchBatch();
    } else if (isBeingViewed()) void refreshWorkbenchSummary();
  });
  document.addEventListener('visibilitychange', refreshWorkbenchIfViewed);
  void refreshWorkbench();
  void refreshWorkbenchBatch();
  return () => {
    unsubscribe();
    document.removeEventListener('visibilitychange', refreshWorkbenchIfViewed);
  };
}

/** 页面打开期间调用；先补读一次，因为没人看时错过的变化不会再通知。 */
export function watchWorkbench(): () => void {
  viewers += 1;
  void refreshWorkbench();
  return () => { viewers -= 1; };
}

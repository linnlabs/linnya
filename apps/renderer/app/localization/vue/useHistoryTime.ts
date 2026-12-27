import { createHistoryTimeView } from '@linnya/plugin-host-contract/renderer/history-time/view';
import type { UseHistoryTimeResult } from '@linnya/plugin-host-contract/renderer/localization';
export type { UseHistoryTimeResult } from '@linnya/plugin-host-contract/renderer/localization';
import { getCurrentScope, onScopeDispose, readonly, ref, type Ref } from 'vue';
import { createRepeatingTimer } from '@linnya/renderer-ui';
import { useLocalizationStore } from '../store/localizationStore';

/** 相对时间（“12 分钟前”）的刷新间隔；所有组件共用一个时钟，没人用时停掉。 */
const CLOCK_INTERVAL_MS = 30_000;

const sharedNow: Ref<number> = ref(Date.now());
const clock = createRepeatingTimer();
let subscribers = 0;

function tick(): void {
  sharedNow.value = Date.now();
}

function subscribeClock(): void {
  subscribers += 1;
  if (clock.running) return;
  tick();
  clock.start(tick, CLOCK_INTERVAL_MS);
  // 窗口隐藏或电脑睡眠时定时器不准。隔夜回来的第一眼就要按现在算“今天”，不能等下一次跳动。
  document.addEventListener('visibilitychange', tick);
}

function unsubscribeClock(): void {
  subscribers = Math.max(0, subscribers - 1);
  if (subscribers > 0 || !clock.running) return;
  clock.stop();
  document.removeEventListener('visibilitychange', tick);
}

/**
 * 界面里显示“某件事发生在什么时候”的唯一入口。规则在 `@app/schemas` 的 history-time，
 * Backend 与命令行用同一份；这里只补当前语言和定时刷新的“现在”。
 */
export function useHistoryTime(): UseHistoryTimeResult {
  const store = useLocalizationStore();
  if (getCurrentScope()) {
    subscribeClock();
    onScopeDispose(unsubscribeClock);
  }
  return createHistoryTimeView(readonly(sharedNow), () => store.currentLocale);
}

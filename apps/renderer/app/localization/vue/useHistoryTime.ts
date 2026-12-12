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

function subscribeClock(): void {
  subscribers += 1;
  if (clock.running) return;
  sharedNow.value = Date.now();
  clock.start(() => { sharedNow.value = Date.now(); }, CLOCK_INTERVAL_MS);
}

function unsubscribeClock(): void {
  subscribers = Math.max(0, subscribers - 1);
  if (subscribers > 0 || !clock.running) return;
  clock.stop();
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

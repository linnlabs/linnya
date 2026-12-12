import { readonly, ref } from 'vue';
import type { LinnyaLocale } from '../localization.ts';
import { createHistoryTimeView } from './view.ts';

export function createHistoryTimeTestRuntime(initialTime: number) {
  const now = ref(initialTime);
  const locale = ref<LinnyaLocale>('zh-CN');
  return {
    useHistoryTime: () => createHistoryTimeView(readonly(now), () => locale.value),
    advance: (ms: number) => { now.value += ms; },
    changeLocale: (value: LinnyaLocale) => { locale.value = value; },
  };
}

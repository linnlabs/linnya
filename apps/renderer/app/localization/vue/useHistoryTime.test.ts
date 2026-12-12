// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, expect, vi } from 'vitest';
import { useHistoryTime, useLocalizationStore } from '@app/localization';
import { defineHistoryTimeContract } from '@linnya/plugin-host-contract/renderer/__tests__/historyTimeContract';

defineHistoryTimeContract('Renderer Host', at => {
  setActivePinia(createPinia());
  vi.useFakeTimers({ now: at });
  return { useHistoryTime, advance: ms => vi.advanceTimersByTime(ms), changeLocale: useLocalizationStore().setCurrentLocale };
});
afterEach(() => {
  try { expect(vi.getTimerCount()).toBe(0); } finally { vi.useRealTimers(); }
});

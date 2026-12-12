import { computed, effectScope } from 'vue';
import { expect, it } from 'vitest';
import type { LinnyaLocale, useHistoryTime } from '../localization.ts';

export function defineHistoryTimeContract(name: string, arrange: (initial: number) => {
  useHistoryTime: typeof useHistoryTime;
  advance(ms: number): void;
  changeLocale(locale: LinnyaLocale): void;
}) {
  it(`${name} · 两处显示随同一时钟和当前语言更新`, () => {
    const at = new Date(2026, 10, 8, 12).getTime();
    const driver = arrange(at);
    const scope = effectScope();
    try {
      scope.run(() => {
        const first = driver.useHistoryTime();
        const second = driver.useHistoryTime();
        expect(second.now).toBe(first.now);
        const label = computed(() => first.historyTime(at));
        expect(label.value).toBe('刚刚');
        driver.advance(60_000);
        expect(label.value).toBe('1 分钟前');
        driver.changeLocale('en-US');
        expect(label.value).toBe('1 min ago');
        driver.advance(60_000);
        expect(second.historyTime(at)).toBe('2 min ago');
      });
    } finally { scope.stop(); }
  });
}

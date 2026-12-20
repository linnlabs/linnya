import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACTIVITY_SCALES } from '../definitions/overviewDisplay';
import { activityLogWindow, activityRange } from './activityRange';
import { activityMidnight } from './activityTime';

const at = (year: number, month: number, date: number) => new Date(year, month - 1, date).getTime();
const DAY = 24 * 60 * 60 * 1000;

afterEach(() => vi.unstubAllEnvs());

describe('工作记录看哪一段', () => {
  it('一年里任何一天打开，选中今天所在整段里的每一天都看得到', () => {
    for (let today = at(2028, 1, 1); today < at(2029, 1, 1); today = activityMidnight(today, 1)) {
      for (const scale of ACTIVITY_SCALES) {
        for (let day = today; ; day = activityMidnight(day, -1)) {
          const range = activityRange(scale, day, today);
          if (!range.recent) break;
          expect(range.from).toBeLessThanOrEqual(day);
          expect(range.to).toBe(activityMidnight(today, 1));
        }
        const { from, to } = activityRange(scale, null, today);
        // 接口一次最多读 372 天。
        expect((to - from) / DAY).toBeLessThanOrEqual(372);
      }
    }
  });

  it('连着往前翻，整段首尾相接，不漏也不重', () => {
    const today = at(2026, 3, 31);
    for (const scale of ACTIVITY_SCALES) {
      let current = activityRange(scale, activityRange(scale, null, today).previous, today);
      for (let step = 0; step < 14; step += 1) {
        const before = activityRange(scale, current.previous, today);
        expect(before.recent).toBe(false);
        expect(before.to).toBe(current.from);
        expect(before.next).toBe(current.from);
        current = before;
      }
    }
  });

  it('换夏令时的那一周仍从零点到零点', () => {
    vi.stubEnv('TZ', 'America/New_York');
    const range = activityRange('week', at(2026, 3, 10), at(2026, 12, 20));
    expect(range).toMatchObject({ from: at(2026, 3, 9), to: at(2026, 3, 16) });
    expect(activityRange('week', at(2026, 3, 8), at(2026, 12, 20)).from).toBe(at(2026, 3, 2));
    expect(activityLogWindow(at(2026, 3, 10))).toEqual({ from: at(2026, 3, 4), to: at(2026, 3, 11) });
  });
});

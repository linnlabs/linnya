import { describe, expect, it } from 'vitest';

import {
  formatLocalCiTestTimeBudget,
  summarizeLocalCiTestTimeBudget,
  type LocalCiTestTimeBudgetSource,
} from '../functions/summarizeLocalCiTestTimeBudget';

const load = { cores: 18, samples: 10, mean: 9.5, max: 13 };

function source(name: string, checkedTests: number, records: readonly (readonly [string, number, number])[]): LocalCiTestTimeBudgetSource {
  return {
    name,
    content: JSON.stringify({
      v: 1,
      checkedTests,
      records: records.map(([test, durationMs, timeoutMs]) => ({ file: 'src/a.test.ts', name: test, durationMs, timeoutMs })),
    }),
  };
}

describe('本地 CI 汇总用例耗时预算', () => {
  it('各次运行合在一起分两档；同一条用例只留比例最高的一次；读不出的文件单列', () => {
    const summary = summarizeLocalCiTestTimeBudget([
      // 合并测试里 30%，失败后隔离重跑时 60%：按 60% 算一条。
      source('1-merged.json', 900, [['retried', 1_500, 5_000], ['exactly half', 2_500, 5_000], ['quarter', 1_250, 5_000]]),
      source('2-rerun.json', 1, [['retried', 3_000, 5_000]]),
      source('3-plugin.json', 100, [['long budget', 9_000, 30_000]]),
      { name: '4-killed.json', content: '{"v":1,"checkedTests":3,"records":[{"file":"src/a' },
      { name: '5-future.json', content: JSON.stringify({ v: 2, checkedTests: 1, records: [] }) },
    ]);

    expect(summary).toMatchObject({ vitestRuns: 3, checkedTests: 1_001, unreadableFiles: ['4-killed.json', '5-future.json'] });
    expect(summary.high.map(entry => [entry.name, entry.ratio])).toEqual([['retried', 0.6], ['exactly half', 0.5]]);
    expect(summary.notice.map(entry => [entry.name, entry.ratio])).toEqual([['long budget', 0.3], ['quarter', 0.25]]);
  });

  it('终端只列高风险全部与注意前 10 条，其余指向回执；没有 Vitest 运行时不输出', () => {
    const notices = Array.from({ length: 12 }, (_, index) => [`notice ${index}`, 1_300 + index, 5_000] as const);
    const lines = formatLocalCiTestTimeBudget(
      summarizeLocalCiTestTimeBudget([source('1.json', 500, [['high', 4_600, 5_000], ...notices])]),
      load,
    );

    expect(lines[0]).toContain('1 次 Vitest 运行、500 条用例（本轮负载均值 9.5 / 18 核）');
    expect(lines).toContain('  高风险（≥50%）');
    expect(lines.some(line => line.includes('92%  4600ms / 5000ms  src/a.test.ts › high'))).toBe(true);
    expect(lines.filter(line => line.includes('› notice'))).toHaveLength(10);
    expect(lines.at(-1)).toBe('    另有 2 条见 summary.json 的 testTimeBudget');

    expect(formatLocalCiTestTimeBudget(summarizeLocalCiTestTimeBudget([source('1.json', 40, [])]), load))
      .toEqual(['用例耗时预算：1 次 Vitest 运行、40 条用例（本轮负载均值 9.5 / 18 核），没有用例达到超时上限的 25%']);
    expect(formatLocalCiTestTimeBudget(summarizeLocalCiTestTimeBudget([]), load)).toEqual([]);
  });
});

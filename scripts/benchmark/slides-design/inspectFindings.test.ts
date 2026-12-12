import { expect, it } from 'vitest';
import { inspectFindings } from './inspectFindings';

it('从 inspect v11 统计优先级和小字号，归档时完整保留说明与建议', () => {
  const line = JSON.stringify({
    kind: 'linnya.slides.inspection-report',
    schemaVersion: 11,
    cliVersion: '1.14.0',
    findingSummary: { p0Count: 0, p1Count: 1, p2Count: 1 },
    findings: [
      { code: 'font_size_below_floor', message: '第 2 页，「来源」的最小字号为 6 pt，低于下限 8 pt。', action: '增大字号' },
      { code: 'empty_slide', message: '第 3 页，页面内可渲染元素为 0 个。', action: '确认空白页是否有意' },
    ],
  });
  expect(inspectFindings(`${line}\n`)).toEqual({
    report: line,
    findings: { p0: 0, p1: 1, p2: 1, fontFloor: 1 },
  });
});

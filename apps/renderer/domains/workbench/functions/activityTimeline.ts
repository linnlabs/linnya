import type { ActivityDay, ActivityRow, ActivitySpan } from '../definitions/activity';
import { activityClock, HOUR, MINUTE } from './activityTime';

interface Axis {
  readonly start: number;
  readonly end: number;
  readonly width: number;
}

/** 保留重复小时各自的时区偏移，回拨当天不能用 setHours 把第二个一点拨回第一个。 */
function hourStart(at: number): number {
  const date = new Date(at);
  return at - date.getMinutes() * MINUTE - date.getSeconds() * 1000 - date.getMilliseconds();
}

export function activityAxis(day: ActivityDay, now: number, width: number): Axis {
  const { rows } = day;
  const first = hourStart(Math.min(...rows.map(row => row.start)));
  const last = hourStart(Math.max(...rows.map(row => row.end))) + HOUR;
  const end = day.today ? now : Math.min(day.to, Math.max(last, first + 4 * HOUR));
  // 凌晨不足四小时时，左边保留空白，不把昨天的刻度或工作段画到今天。
  const start = Math.min(first, hourStart(end - 4 * HOUR));
  return { start, end, width };
}

function position(axis: Axis, at: number): number {
  return (at - axis.start) / (axis.end - axis.start) * axis.width;
}

export function activityTicks(axis: Axis, midnight: number) {
  // 每个标签要能放下两位小时、分钟和两侧留白。优先用常见的整小时间距。
  const space = 90;
  const step = [1, 2, 3, 4, 6, 8, 12, 24].find(n => position(axis, axis.start + n * HOUR) >= space) ?? 24;
  const ticks: { time: number; left: number; label: string }[] = [];
  for (let at = Math.max(axis.start, midnight); at < axis.end; at += step * HOUR) {
    const left = position(axis, at);
    if (axis.width - left < 24) break;
    const label = activityClock(at).replace(/^0(?=\d)/u, '');
    if (ticks[ticks.length - 1]?.label !== label) ticks.push({ time: at, left, label });
  }
  return ticks;
}

function minimumWidth(span: ActivitySpan, outputs: boolean): number {
  if (!outputs || !span.outputs.length) return 8;
  return span.outputs.length === 1 ? 22 : 26 + String(span.outputs.length).length * 7;
}

/** 先给每条留可点的空间，短段从终点向左补宽；紧挨着的条各留一个独立热区。 */
export function positionActivityBars(axis: Axis, row: ActivityRow, outputs: boolean) {
  const sizes = row.bars.map(span => minimumWidth(span, outputs));
  let reserved = sizes.reduce((sum, size) => sum + size, 0);
  const scale = reserved > axis.width ? axis.width / reserved : 1;
  let previous = 0;
  return row.bars.map((bar, index) => {
    const minimum = (sizes[index] ?? 0) * scale;
    const limit = axis.width - reserved * scale;
    reserved -= sizes[index] ?? 0;
    const end = Math.min(axis.width - reserved * scale, Math.max(position(axis, bar.end), previous + minimum));
    const left = Math.max(previous, Math.min(limit, position(axis, bar.start), end - minimum));
    previous = end;
    const gap = bar.status === 'running' || end - left < 3 ? 0 : 1;
    return { bar, left, end, width: end - left - gap };
  });
}

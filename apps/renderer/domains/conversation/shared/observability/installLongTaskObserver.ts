import { recordPerfSample } from '@/shared/observability';
import { isConversationPerfEnabled, publishConversationPerf } from './conversationPerf';

export const STARTUP_FIRST_PAINT_READY_MARK = 'linnya:startup:first-paint-ready' as const;

export type LongTaskOwner = 'startup' | 'conversation';

export interface InstallLongTaskObserverOptions {
  readConversationId?: () => string | null;
  /** 读取首帧就绪时刻（毫秒，与 PerformanceEntry.startTime 同源）；默认读取启动首帧标记。 */
  readStartupReadyAtMs?: () => number | null;
}

let installed = false;
let observer: PerformanceObserver | null = null;

export function readStartupFirstPaintReadyAtMs(
  perf: Pick<Performance, 'getEntriesByName'> | undefined = typeof performance !== 'undefined' ? performance : undefined,
): number | null {
  if (!perf || typeof perf.getEntriesByName !== 'function') return null;
  const entries = perf.getEntriesByName(STARTUP_FIRST_PAINT_READY_MARK, 'mark');
  const last = entries[entries.length - 1];
  return last && typeof last.startTime === 'number' && Number.isFinite(last.startTime)
    ? last.startTime
    : null;
}

/**
 * 按阶段归属主线程长任务：
 * - 首帧尚未就绪，或长任务起始时刻早于 `linnya:startup:first-paint-ready`（如冷启动期 `main.js` 模块求值），
 *   按 `linnya:startup:long-task.main-thread` 归到 `startup` 阶段，保留启动期观测而不污染对话预算；
 * - 首帧就绪之后产生的长任务归到 `conversation`（`linnya:conversation:long-task.main-thread`）。
 */
export function resolveLongTaskOwner(input: {
  readonly entryStartTimeMs: number;
  readonly startupReadyAtMs: number | null;
}): LongTaskOwner {
  if (input.startupReadyAtMs === null) return 'startup';
  if (Number.isFinite(input.entryStartTimeMs) && input.entryStartTimeMs < input.startupReadyAtMs) {
    return 'startup';
  }
  return 'conversation';
}

export function recordObservedLongTask(
  entry: Pick<PerformanceEntry, 'name' | 'startTime' | 'duration'>,
  options: InstallLongTaskObserverOptions = {},
): LongTaskOwner | null {
  if (!isConversationPerfEnabled()) return null;

  const startupReadyAtMs = (options.readStartupReadyAtMs ?? readStartupFirstPaintReadyAtMs)();
  const owner = resolveLongTaskOwner({
    entryStartTimeMs: entry.startTime,
    startupReadyAtMs,
  });

  if (owner === 'startup') {
    recordPerfSample({
      owner: 'startup',
      step: 'long-task.main-thread',
      kind: 'long-task',
      timestampMs: entry.startTime,
      durationMs: entry.duration,
      details: {
        name: entry.name,
        phase: 'startup',
      },
    });
    return owner;
  }

  const conversationId = options.readConversationId?.() ?? undefined;
  publishConversationPerf({
    kind: 'long-task',
    phase: 'main-thread',
    timestamp: entry.startTime,
    durationMs: entry.duration,
    conversationId,
    details: {
      name: entry.name,
    },
  });
  return owner;
}

export function installLongTaskObserver(options: InstallLongTaskObserverOptions = {}): void {
  if (installed) return;
  if (observer !== null) return;
  installed = true;

  if (!isConversationPerfEnabled()) return;
  if (typeof window === 'undefined' || typeof PerformanceObserver === 'undefined') return;

  const supportedEntryTypes = PerformanceObserver.supportedEntryTypes;
  if (!supportedEntryTypes.includes('longtask')) return;

  observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      recordObservedLongTask(entry, options);
    }
  });
  observer.observe({ entryTypes: ['longtask'] });
}

export function resetLongTaskObserverForTest(): void {
  observer?.disconnect();
  observer = null;
  installed = false;
}

import {
  isPerfObservabilityEnabled,
  readPerfNowMs,
  recordPerfSample,
  type PerfMetricValue,
} from '@/shared/observability';

export type ConversationPerfKind =
  | 'history-load'
  | 'virtual-layout'
  | 'virtual-scroll'
  | 'virtual-item'
  | 'window-prepend'
  | 'image-load'
  | 'long-task';

export type ConversationPerfMetricValue = PerfMetricValue;

export interface ConversationPerfSample {
  kind: ConversationPerfKind;
  phase: string;
  timestamp: number;
  durationMs?: number;
  conversationId?: string;
  details?: Record<string, ConversationPerfMetricValue>;
}

const CONVERSATION_PERF_OWNER = 'conversation' as const;

export function isConversationPerfEnabled(): boolean {
  return isPerfObservabilityEnabled();
}

export function readConversationPerfNowMs(): number {
  return readPerfNowMs();
}

function normalizePhaseSegment(phase: string): string {
  const normalized = phase
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/gu, '-')
    .replace(/\.{2,}/gu, '.')
    .replace(/^[.-]+|[.-]+$/gu, '');
  return normalized || 'event';
}

/**
 * 将对话域采样统一写入 Renderer 单一性能收集口（`window.__LINNYA_PERF__`，owner=`conversation`）。
 * 仅在开发或探针模式记录，正式版直接空返回；不再挂载旧的 `window.__CONVERSATION_PERF__`。
 */
export function publishConversationPerf(
  sample: Omit<ConversationPerfSample, 'timestamp'> & { timestamp?: number },
): void {
  if (!isConversationPerfEnabled()) return;

  const details: Record<string, PerfMetricValue> = {
    ...(sample.details ?? {}),
    phase: sample.phase,
    ...(sample.conversationId !== undefined ? { conversationId: sample.conversationId } : {}),
  };

  recordPerfSample({
    owner: CONVERSATION_PERF_OWNER,
    step: `${sample.kind}.${normalizePhaseSegment(sample.phase)}`,
    kind: sample.kind,
    timestampMs: sample.timestamp ?? readConversationPerfNowMs(),
    ...(sample.durationMs !== undefined ? { durationMs: sample.durationMs } : {}),
    details,
  });
}

import { z } from 'zod';
import type {
  ConversationCitationDependencySnapshot,
  ConversationCompleteVisualTurnId,
  ConversationUiMessage,
  ConversationContextUsageSource,
  ConversationUiWindowLeadingTurn,
} from '@app/schemas';
import { ConversationUiWindowCollapseQueryShape } from '@app/schemas';
import {
  SubRunTraceKind as RuntimeSubRunTraceKindSchema,
  type SubRunTraceEvent,
} from '@linnlabs/linnkit/contracts';

const DEFAULT_LIMIT = 80;
const MIN_LIMIT = 1;
const MAX_LIMIT = 200;
const DEFAULT_SUBRUN_TRACE_LIMIT = 2000;
const MAX_SUBRUN_TRACE_LIMIT = 2000;

/** HTTP query 直接消费 Linnkit Runtime kind；Host 不拥有第二套 trace enum。 */
export const SubrunTraceKindSchema = RuntimeSubRunTraceKindSchema;

function parseSubrunTraceKinds(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) {
    return value.flatMap(parseSubrunTraceKinds).filter((kind): kind is string => typeof kind === 'string');
  }
  if (typeof value !== 'string') return undefined;
  const kinds = value
    .split(',')
    .map(kind => kind.trim())
    .filter(kind => kind.length > 0);
  return kinds.length > 0 ? kinds : undefined;
}

export const UiMessagesLimitQuerySchema = z.object({
  ...ConversationUiWindowCollapseQueryShape,
  limit: z.coerce.number()
    .int()
    .min(MIN_LIMIT)
    .max(MAX_LIMIT)
    .default(DEFAULT_LIMIT),
});

export const UiMessagesCursorQuerySchema = UiMessagesLimitQuerySchema.extend({
  cursor: z.coerce.number().int().positive(),
});

export const UiMessagesAroundQuerySchema = z.xor([
  UiMessagesLimitQuerySchema.extend({
    anchor_message_id: z.string().trim().min(1),
  }),
  UiMessagesLimitQuerySchema.extend({
    run_id: z.string().trim().min(1),
  }),
]);

export const SubrunTraceQuerySchema = z.object({
  parent_tool_call_id: z.string().trim().min(1),
  subrun_id: z.string().trim().min(1),
  kinds: z.preprocess(
    parseSubrunTraceKinds,
    z.array(SubrunTraceKindSchema).min(1).optional(),
  ),
  limit: z.coerce.number()
    .int()
    .min(1)
    .max(MAX_SUBRUN_TRACE_LIMIT)
    .default(DEFAULT_SUBRUN_TRACE_LIMIT),
  cursor: z.coerce.number().int().positive().optional(),
});

export type UiMessagesLimitQuery = z.infer<typeof UiMessagesLimitQuerySchema>;
export type UiMessagesCursorQuery = z.infer<typeof UiMessagesCursorQuerySchema>;
export type UiMessagesAroundQuery = z.infer<typeof UiMessagesAroundQuerySchema>;
export type SubrunTraceQuery = z.infer<typeof SubrunTraceQuerySchema>;
export type SubrunTraceKind = z.infer<typeof SubrunTraceKindSchema>;

export type UiMessageResponse = ConversationUiMessage;

export type UiMessagesWindowResponse =
  | {
      readonly status: 'ready';
      readonly conversation_id: string;
      readonly messages: readonly UiMessageResponse[];
      readonly latest_context_usage: ConversationContextUsageSource | null;
      readonly leading_turn: ConversationUiWindowLeadingTurn | null;
      readonly foldable_turn_ids: readonly string[];
      readonly citation_dependencies: Readonly<Record<string, ConversationCitationDependencySnapshot>>;
      readonly has_more_before: boolean;
      readonly has_more_after: boolean;
      readonly prev_cursor?: number;
      readonly next_cursor?: number;
      readonly revision: number;
    }
  | {
      readonly status: 'preparing';
      readonly conversation_id: string;
    }
  | {
      readonly status: 'anchor-not-found';
      readonly conversation_id: string;
      readonly anchor_message_id?: string;
      readonly run_id?: string;
    };

export type UiMessagesRefreshResponse = UiMessagesWindowResponse | {
  readonly status: 'unchanged';
  readonly conversation_id: string;
  readonly revision: number;
};

/**
 * 启动维护没能重建这段对话的 read model：投影仍为 pending，但等待不会变成 ready。
 * 只出现在 HTTP 窗口端点；CLI 的 messages 合同继续只看到 preparing，所以不并入上面的读取结果。
 */
export interface UiMessagesUnavailableResponse {
  readonly status: 'unavailable';
  readonly conversation_id: string;
}

export type UiMessagesWindowHttpResponse = UiMessagesWindowResponse | UiMessagesUnavailableResponse;

export interface ConversationTurnIndexItemResponse {
  readonly visual_turn_id: ConversationCompleteVisualTurnId;
  readonly ordinal: number;
  readonly summary: string;
  readonly anchor_message_id: string;
  readonly sort_seq: number;
}

export type ConversationTurnIndexResponse =
  | {
      readonly status: 'ready';
      readonly conversation_id: string;
      readonly turns: readonly ConversationTurnIndexItemResponse[];
      readonly revision: number;
    }
  | {
      readonly status: 'preparing';
      readonly conversation_id: string;
    };

export type ConversationSubrunTraceResponse =
  | {
      readonly status: 'ready';
      readonly conversation_id: string;
      readonly parent_tool_call_id: string;
      readonly subrun_id: string;
      readonly events: readonly SubRunTraceEvent[];
      readonly next_cursor: number | null;
      readonly revision: number;
    }
  | {
      readonly status: 'preparing';
      readonly conversation_id: string;
    };

import type { CanonicalInferenceEvent } from '@linnlabs/linnkit/ports';
import type { AiSdkInferenceRoute } from '@linnlabs/linnkit-provider-ai-sdk';
import { expect } from 'vitest';

import { runToolRoundTrip } from '../fixtures/dedicatedProviderCodecFixture';

/**
 * Provider conformance 的共享夹具：只承接各协议族共有、且与厂商无关的那部分。
 * 厂商独有的 wire 字段（`x_groq.usage`、`reasoning_content`、`thought_signature` 等）
 * 必须由各用例原样写出，不在这里压平成统一形状，否则协议回归会被夹具吃掉。
 */

export type ProviderToolRoundTripResult = Awaited<ReturnType<typeof runToolRoundTrip>>;

/** OpenAI Chat SSE 分片外壳：`id/created/model/choices` 是各厂商一致的部分。 */
export function chatCompletionChunk(args: {
  readonly model: string;
  readonly delta: Record<string, unknown>;
  readonly finishReason?: string | null;
  readonly id?: string;
  readonly created?: number;
  readonly index?: number;
  /** 少数网关不回 `created`（OpenRouter），其余字段保持一致。 */
  readonly omitCreated?: boolean;
  /** usage 等厂商原始分片字段，原样挂在分片外层。 */
  readonly extra?: Record<string, unknown>;
}): Record<string, unknown> {
  return {
    id: args.id ?? 'response-1',
    ...(args.omitCreated ? {} : { created: args.created ?? 1 }),
    model: args.model,
    choices: [{
      index: args.index ?? 0,
      delta: args.delta,
      finish_reason: args.finishReason ?? null,
    }],
    ...args.extra,
  };
}

/** `tool_calls` 分片里的单个调用；`extra` 承载厂商额外字段（如 `type: 'function'`）。 */
export function chatToolCallDelta(args: {
  readonly name: string;
  readonly arguments: string;
  readonly id?: string;
  /** 少数 codec（Mistral）不发 index，省略后字段不出现。 */
  readonly index?: number;
  readonly extra?: Record<string, unknown>;
}): Record<string, unknown> {
  return {
    ...(args.index === undefined ? {} : { index: args.index }),
    ...(args.id === undefined ? {} : { id: args.id }),
    ...args.extra,
    function: { name: args.name, arguments: args.arguments },
  };
}

/** `continuation.producer` 的去重块；各 codec 的 kind/payload 仍由用例自己写。 */
export function continuationProducer(route: AiSdkInferenceRoute): {
  readonly model_id: string;
  readonly endpoint_id: string;
  readonly api_surface: string;
  readonly capability_id: string;
  readonly endpoint_model_id: string;
} {
  return {
    model_id: route.model_id,
    endpoint_id: route.endpoint_id,
    api_surface: route.surface,
    capability_id: route.capability_id,
    endpoint_model_id: route.endpoint_model_id,
  };
}

export interface CanonicalUsageExpectation {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens?: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
}

/** 通用 canonical usage 断言；rawUsage 等厂商原始载荷由需要精确断言的用例单独写。 */
export function expectCanonicalUsage(
  events: readonly CanonicalInferenceEvent[],
  usage: CanonicalUsageExpectation
): void {
  expect(events).toEqual(
    expect.arrayContaining([{
      type: 'usage',
      usage: expect.objectContaining({
        ...usage,
        source: 'provider-response-usage',
        confidence: 'actual',
      }),
    }])
  );
}

export function expectThoughtDelta(
  events: readonly CanonicalInferenceEvent[],
  text: string
): void {
  expect(events).toEqual(expect.arrayContaining([{ type: 'thought_delta', text }]));
}

export type ToolCallExpectation = {
  readonly id: string;
  readonly name: string;
  readonly arguments: Record<string, unknown>;
};

export function expectToolCallEnd(
  events: readonly CanonicalInferenceEvent[],
  call: ToolCallExpectation,
  index = 0
): void {
  expect(events).toEqual(
    expect.arrayContaining([{ type: 'tool_call_end', index, call }])
  );
}

/** 调用自己带 provider continuation 的 codec：只断言 wire 事实，不要求整对象相等。 */
export function expectToolCallEndContaining(
  events: readonly CanonicalInferenceEvent[],
  call: Readonly<Record<string, unknown>>,
  index = 0
): void {
  expect(events).toEqual(
    expect.arrayContaining([{
      type: 'tool_call_end',
      index,
      call: expect.objectContaining(call),
    }])
  );
}

export function expectToolUseFinish(events: readonly CanonicalInferenceEvent[]): void {
  expect(events).toEqual(
    expect.arrayContaining([{ type: 'finish', reason: 'tool_use' }])
  );
}

export function expectTerminalFinish(
  events: readonly CanonicalInferenceEvent[],
  reason: 'stop' | 'length' | 'tool_use' = 'stop'
): void {
  expect(events.at(-1)).toEqual({ type: 'finish', reason });
}

export interface ChatCompletionsToolRoundTripExpectation {
  readonly model: string;
  readonly url?: string;
  readonly streamOptions?: unknown;
  readonly toolChoice?: unknown;
  readonly requestExtra?: Record<string, unknown>;
  readonly reasoningText?: string;
  readonly call?: ToolCallExpectation;
  /** 部分 codec 在 tool_call_end 上额外带 continuation，此时按 objectContaining 断言。 */
  readonly callAssertion?: 'exact' | 'partial';
  /** 省略时由用例自己断言 usage（需要精确比较 rawUsage 的 codec）。 */
  readonly usage?: CanonicalUsageExpectation;
  /** 第二轮 wire messages 原文；每家 codec 的字段名与形状差异全部写在各用例里。 */
  readonly messages: readonly unknown[];
}

/**
 * OpenAI Chat 系两轮工具回放的公共断言：请求数、端点、凭据、请求外壳、首轮事件与次轮回放。
 * 只覆盖各家族完全一致的部分；任何厂商独有字段都应出现在入参里，不在内部补齐。
 */
export function expectChatCompletionsToolRoundTrip(
  result: ProviderToolRoundTripResult,
  expectation: ChatCompletionsToolRoundTripExpectation
): void {
  const call = expectation.call ?? {
    id: 'call-1',
    name: 'read_file',
    arguments: { path: '/tmp/a' },
  };
  expect(result.requests).toHaveLength(2);
  expect(result.requests[0]?.url).toBe(
    expectation.url ?? 'https://fixture.invalid/v1/chat/completions'
  );
  expect(result.requests[0]?.headers.get('authorization')).toBe('Bearer fixture-secret');
  expect(result.requests[0]?.body).toMatchObject({
    model: expectation.model,
    stream: true,
    ...(expectation.streamOptions === undefined
      ? {}
      : { stream_options: expectation.streamOptions }),
    tools: [{ type: 'function', function: { name: 'read_file' } }],
    ...expectation.requestExtra,
  });
  if (expectation.toolChoice !== undefined) {
    expect(result.requests[0]?.body).toHaveProperty('tool_choice', expectation.toolChoice);
  }
  if (expectation.reasoningText !== undefined) {
    expectThoughtDelta(result.firstEvents, expectation.reasoningText);
  }
  if (expectation.callAssertion === 'partial') {
    expectToolCallEndContaining(result.firstEvents, call);
  } else {
    expectToolCallEnd(result.firstEvents, call);
  }
  if (expectation.usage) expectCanonicalUsage(result.firstEvents, expectation.usage);
  expectToolUseFinish(result.firstEvents);
  expect(result.requests[1]?.body).toMatchObject({ messages: expectation.messages });
  expectTerminalFinish(result.secondEvents);
}

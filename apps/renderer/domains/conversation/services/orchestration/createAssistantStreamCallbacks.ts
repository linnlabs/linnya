import type { SSEEvent, SSEThoughtEvent } from '@linnlabs/linnkit/contracts';

import type { AssistantServiceCallbacks } from '../../types';
import type { ConversationStreamCallbacks } from '../conversationService';

interface CreateAssistantStreamCallbacksInput {
  readonly callbacks: AssistantServiceCallbacks;
  readonly routeEvent: (event: SSEEvent) => Promise<boolean>;
  readonly projectsConversationEvents: boolean;
  readonly signal: AbortSignal;
  readonly resolveExecutionFailureMessage: () => string;
}

/**
 * 统一两类 assistant 请求的 SSE 接线顺序。
 *
 * 统一路由负责会话投影；调用方回调只保留非统一模式的数据消费，以及工具副作用、编辑器
 * 流式写回和请求生命周期。这些职责不能因请求是首次发送还是 HITL 续跑而发生漂移。
 */
export function createAssistantStreamCallbacks(
  input: CreateAssistantStreamCallbacksInput,
): ConversationStreamCallbacks {
  const {
    callbacks,
    routeEvent,
    projectsConversationEvents,
    signal,
  } = input;

  return {
    onUserInputCommitted: event => callbacks.onUserInputCommitted?.(event),
    async onEvent(event) {
      // 专用 Markdown 流不参与会话，不能占用当前请求的 turn 或去重身份。
      if (event.type === 'markdown_chunk' || !await routeEvent(event)) return;

      // 这些调用方会写入编辑器或执行工具副作用，接入统一投影后仍需逐个等待。
      if (event.type === 'tool_output') await callbacks.onToolOutput?.(event);
      if (event.type === 'subrun_trace') await callbacks.onSubRunTrace?.(event);
      if (event.type === 'final_answer') await callbacks.onFinalAnswer?.(event);
      if (event.type === 'final_answer_chunk') await callbacks.onFinalAnswerChunk?.(event);

      // 无会话投影的调用方自行消费展示内容，避免同一事件被渲染两次。
      if (projectsConversationEvents) return;
      if (event.type === 'thought') {
        const content = resolveThoughtContent(event);
        if (content !== undefined) await callbacks.onThought?.(content);
      }
      if (event.type === 'tool_call_decision') await callbacks.onToolCall?.(event);
      if (event.type === 'tool_process') await callbacks.onToolProcess?.(event);
      if (event.type === 'error') {
        const message = event.error || (typeof event.details === 'string' ? event.details : '');
        await callbacks.onError?.(new Error(message || input.resolveExecutionFailureMessage()));
      }
    },
    onTransportEnd: async (event) => {
      // 取消后的本地 reader 收尾属于旧请求，不得触发投影或调用方收尾。
      if (signal.aborted) return;
      if (event) {
        // 会话投影可以因 lane/visibility 拒绝事件，但当前请求仍必须完成 transport 收尾。
        await routeEvent(event);
      }
      await callbacks.onTransportEnd?.(event);
    },
  };
}

function resolveThoughtContent(event: SSEThoughtEvent): string | undefined {
  if (typeof event.delta === 'string') return event.delta;
  if (event.is_complete && typeof event.content === 'string') return event.content;
  return undefined;
}

import type { CanonicalInferenceEvent } from '@linnlabs/linnkit/ports';
import { resolveAiSdkStreamReliabilityPolicy } from '../features/stream-reliability';
import { failureEvent } from './failureEvent';
import {
  projectAiSdkRequestDiagnostic,
  type AiSdkRequestDiagnosticSummary,
} from '../functions/projectAiSdkRequestDiagnostic';
import { assertAiSdkInferenceRouteMatchesCapability } from '../functions/assertAiSdkInferenceRouteMatchesCapability';
import type {
  AiSdkInferenceCapability,
  AiSdkInferenceSurface,
  AiSdkLanguageModelRegistry,
} from '../definitions/aiSdkInferenceSurface';
import type { AiSdkInferenceCapabilityId } from '../definitions/aiSdkCapabilityIds';
import type {
  AiSdkLanguageDiagnosticSink,
  AiSdkLanguageStreamPartType,
} from '../definitions/aiSdkLanguageDiagnostic';

export interface AiSdkInferenceCapabilityDependencies {
  readonly language_models: AiSdkLanguageModelRegistry;
  /** 仅供 Host composition/test 注入；不是 Provider 或模型字段。 */
  readonly stream_idle_timeout_ms?: number;
  /** adapter 只发布脱敏诊断事件，日志实现与文案由 Host 决定。 */
  readonly diagnostic_sink?: AiSdkLanguageDiagnosticSink;
}

export function createAiSdkInferenceCapability(
  id: AiSdkInferenceCapabilityId,
  surface: AiSdkInferenceSurface,
  dependencies: AiSdkInferenceCapabilityDependencies
): AiSdkInferenceCapability {
  const streamReliability = resolveAiSdkStreamReliabilityPolicy(
    dependencies.stream_idle_timeout_ms
  );
  const attemptsByTrace = new Map<string, number>();

  const nextRetryCount = (traceId: string): number => {
    const attemptNumber = attemptsByTrace.get(traceId) ?? 0;
    attemptsByTrace.set(traceId, attemptNumber + 1);
    // trace id 在正常 run 中只活跃很短时间；这个上限避免异常调用方长期制造无界 map。
    if (attemptsByTrace.size > 1024) {
      const oldest = attemptsByTrace.keys().next().value;
      if (oldest !== undefined && oldest !== traceId) attemptsByTrace.delete(oldest);
    }
    return attemptNumber;
  };

  return {
    id,
    api_surface: surface,
    async *stream(invocation) {
      const { request, route } = invocation;
      assertAiSdkInferenceRouteMatchesCapability(route, id, surface);
      const requestDiagnostic: AiSdkRequestDiagnosticSummary =
        projectAiSdkRequestDiagnostic(request);
      const retryCount = nextRetryCount(request.invocation.trace_id);
      const diagnosticContext = {
        attempt_id: request.invocation.attempt_id,
        request_fingerprint: requestDiagnostic.request_fingerprint,
      };
      yield {
        type: 'start',
        model_id: request.model_id,
        attempt_id: request.invocation.attempt_id,
      };

      let lastProviderPartType: AiSdkLanguageStreamPartType | undefined;
      let terminalEventReceived = false;
      let terminalEventType: 'finish' | 'failure' | undefined;
      const observeEvent = (event: CanonicalInferenceEvent): CanonicalInferenceEvent => {
        if (event.type === 'finish' || event.type === 'failure') {
          // 消费者收到终态就可能 break，必须在 yield 前登记，不能等恢复 generator。
          terminalEventReceived = true;
          terminalEventType = event.type;
        }
        return event;
      };
      const providerAbortController = new AbortController();
      const forwardRequestAbort = () => providerAbortController.abort(request.signal?.reason);
      if (request.signal?.aborted) {
        forwardRequestAbort();
      } else {
        request.signal?.addEventListener('abort', forwardRequestAbort, { once: true });
      }

      try {
        // 首次加载也属于本次 attempt。先登记取消，再加载，失败沿用请求投影的终态与诊断。
        const { streamAiSdkInference } = await import('./streamAiSdkInference');
        providerAbortController.signal.throwIfAborted();
        const events = streamAiSdkInference(invocation, {
          dependencies,
          streamReliability,
          providerAbortController,
          imageBytes: requestDiagnostic.image_bytes,
          diagnosticContext,
          onProviderPart(type) {
            lastProviderPartType = type;
          },
        });
        for await (const event of events) {
          yield observeEvent(event);
        }
      } catch (error: unknown) {
        yield observeEvent(failureEvent(
          error, request.signal, 'request_projection', invocation.provider_failure_classifier,
          dependencies.diagnostic_sink, diagnosticContext,
        ));
      } finally {
        request.signal?.removeEventListener('abort', forwardRequestAbort);
        // SDK 用 tee 保留回放分支，关闭消费分支不会停止 fetch；终态前退订要在请求 owner 收口。
        if (!terminalEventReceived) providerAbortController.abort();
        dependencies.diagnostic_sink?.publish({
          type: 'attempt_observed',
          attempt_id: request.invocation.attempt_id,
          capability_id: id,
          surface,
          endpoint_id: route.endpoint_id,
          endpoint_model_id: route.endpoint_model_id,
          ...requestDiagnostic,
          retry_count: retryCount,
          terminal_event_received: terminalEventReceived,
          ...(terminalEventType ? { terminal_event_type: terminalEventType } : {}),
          ...(lastProviderPartType ? { last_provider_part_type: lastProviderPartType } : {}),
        });
      }
    },
  };
}

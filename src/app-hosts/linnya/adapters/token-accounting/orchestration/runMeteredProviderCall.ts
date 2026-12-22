import { ModelCallPurposeSchema } from '@app/schemas/plugins/inference-worker';
import {
  beginProviderOutboundAttempt,
  type ProviderOutboundAttemptStart,
  type ProviderOutboundDiagnosticsPort,
  type ProviderOutboundFailureSummary,
} from 'src/domains/provider-diagnostics/features/provider-outbound';
import type { ModelCallFailure } from '../definitions/modelCall';
import type { OneShotUsageRecorder } from '../definitions/oneShotAttempt';
import { createModelCallSettlement } from './createModelCallSettlement';
import { runMeteredModelCall, type MeteredModelCall } from './runMeteredModelCall';

const settlements = {
  embedding: createModelCallSettlement('Embedding', '向量生成'),
  reranking: createModelCallSettlement('Reranking', '重排'),
  image_generation: createModelCallSettlement('ImageGeneration', '图片生成'),
  document_ocr: createModelCallSettlement('DocumentOcr', '文档识别'),
};

interface ReportedInputUsage {
  readonly inputTokens?: number;
}

export interface MeteredProviderCall<T> {
  readonly purpose: string;
  readonly signal?: AbortSignal;
  readonly outbound: ProviderOutboundAttemptStart & { readonly operation: keyof typeof settlements };
  readonly request: (reportUsage: (usage: ReportedInputUsage | undefined) => void) => Promise<T>;
  readonly classifyError: (error: unknown) => {
    readonly failure: ProviderOutboundFailureSummary;
    readonly error: unknown;
  };
  readonly reject: MeteredModelCall<T>['reject'];
}

/**
 * 向量、重排、图片和文档识别真正请求供应商时走这里，诊断快照与用量在同一处开始和结束。
 * 模型、凭据和路由检查都在调用之前完成，因此走到这里就是一次请求，不必再判断算不算发出去了。
 */
export async function runMeteredProviderCall<T>(
  host: { readonly recordUsage: OneShotUsageRecorder; readonly diagnostics: ProviderOutboundDiagnosticsPort },
  call: MeteredProviderCall<T>,
): Promise<T> {
  const { purpose, signal, outbound } = call;
  if (!ModelCallPurposeSchema.safeParse(purpose).success) {
    throw call.reject('invalid_request', '模型调用的 purpose 只能包含小写字母、数字、下划线和点，长度 1 到 80');
  }
  // 开始前已取消就没有请求，不记次数。错误仍按本能力的取消归类交给调用方。
  if (signal?.aborted) throw call.classifyError(signal.reason).error;

  const attempt = beginProviderOutboundAttempt(host.diagnostics, outbound);
  let reported: ReportedInputUsage | undefined;
  const readUsage = () => reported
    ? {
        provenance: 'provider_reported' as const,
        ...(reported.inputTokens === undefined ? {} : { input_tokens: reported.inputTokens }),
      }
    : { provenance: 'not_reported' as const };
  const project = ({ kind, code }: ProviderOutboundFailureSummary): ModelCallFailure => ({
    kind, code, cancelled: signal?.aborted === true || kind === 'aborted', requestSent: true,
  });

  return runMeteredModelCall(settlements[outbound.operation], host.recordUsage, {
    purpose,
    modelId: outbound.route.model_id,
    async request(reportUsage) {
      const reply = await call.request(usage => {
        reported = usage;
        // 这些能力只有输入用量。供应商没有报 token 时留空，账上算未计价。
        reportUsage(usage?.inputTokens === undefined ? undefined : {
          inputTokens: usage.inputTokens, outputTokens: 0,
          source: 'provider-response-usage', confidence: 'actual',
        });
      });
      attempt.succeed({ finish_reason: 'completed', usage: readUsage() });
      return reply;
    },
    classifyError(cause) {
      const { failure, error } = call.classifyError(cause);
      const { kind, code, retryable } = failure;
      attempt.fail({ usage: readUsage(), failure: { kind, code, retryable } });
      return { failure: project(failure), error };
    },
    // 请求信号中止一律记为取消，与文字请求一致。
    classifyReply: () => signal?.aborted
      ? project({ kind: 'aborted', code: 'request_aborted', retryable: false })
      : undefined,
    reject: call.reject,
  });
}

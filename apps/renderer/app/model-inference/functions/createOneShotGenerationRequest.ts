import {
  ONE_SHOT_FAILURE_KINDS,
  OneShotGenerationRequestSchema,
  type OneShotFailureKind,
  type OneShotGenerationRequest,
  type OneShotInput,
  type OneShotPurpose,
} from '@app/schemas';
import type { ReasoningEffort } from '@linnlabs/linnkit/contracts';
import { isRecord } from '@linnya/foundation';
import { OneShotGenerationError } from '../definitions/oneShotGeneration';

export interface ResolvedOneShotModelConfig {
  readonly modelId: string;
  readonly reasoningEffort?: ReasoningEffort;
}

const ONE_SHOT_FAILURE_KIND_SET: ReadonlySet<string> = new Set(ONE_SHOT_FAILURE_KINDS);

function isOneShotFailureKind(value: unknown): value is OneShotFailureKind {
  return typeof value === 'string' && ONE_SHOT_FAILURE_KIND_SET.has(value);
}

/**
 * 组装并按共享线上合同校验一次性请求体。
 *
 * TS 调用方已在编译期由 OneShotInput<P> 约束；这里再走一次 schema 校验，
 * 拦住 JS 调用方或运行时边界传入的空串与多余字段。
 */
export function createOneShotGenerationRequest<P extends OneShotPurpose>(
  purpose: P,
  input: OneShotInput<P>,
  modelConfig: ResolvedOneShotModelConfig,
): OneShotGenerationRequest {
  const candidate = {
    purpose,
    input,
    modelId: modelConfig.modelId,
    ...(modelConfig.reasoningEffort !== undefined
      ? { reasoningEffort: modelConfig.reasoningEffort }
      : {}),
  };
  const parsed = OneShotGenerationRequestSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new OneShotGenerationError(
      `Invalid one-shot generation request for purpose=${purpose}: ${parsed.error.message}`,
      {
        kind: 'invalid_request',
        code: 'one_shot.invalid_request',
        purpose,
      },
    );
  }
  return parsed.data;
}

export function parseOneShotHttpFailure(
  status: number,
  detail: string,
  purpose: OneShotPurpose,
): OneShotGenerationError {
  const trimmed = detail.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isRecord(parsed)) {
        const kind: OneShotFailureKind = isOneShotFailureKind(parsed.kind)
          ? parsed.kind
          : status === 400
            ? 'invalid_request'
            : 'transport';
        const code =
          typeof parsed.code === 'string' && parsed.code.length > 0
            ? parsed.code
            : `http_${status}`;
        const message =
          typeof parsed.message === 'string' && parsed.message.length > 0
            ? parsed.message
            : typeof parsed.error === 'string' && parsed.error.length > 0
              ? parsed.error
              : `HTTP ${status}`;
        return new OneShotGenerationError(message, { kind, code, purpose });
      }
    } catch {
      // 响应体不是有效 JSON，按纯文本错误详情处理。
    }
  }

  return new OneShotGenerationError(trimmed || `HTTP ${status}`, {
    kind: status === 400 ? 'invalid_request' : 'transport',
    code: `http_${status}`,
    purpose,
  });
}

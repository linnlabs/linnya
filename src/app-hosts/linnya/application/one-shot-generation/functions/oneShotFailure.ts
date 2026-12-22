import type { OneShotFailureKind } from '@app/schemas';
import type { TextGenerationAttemptFailure } from '../../../adapters/inference';
import type { OneShotFailure } from '../definitions/oneShotGeneration';

const messages: Record<OneShotFailureKind, string> = {
  invalid_request: '生成请求无效。',
  model_unavailable: '所选模型不可用。请检查模型设置。',
  transport: '模型连接中断。',
  provider: '模型服务无法完成请求。',
  protocol: '无法处理生成结果。',
  content_filter: '模型服务已过滤生成内容。',
};

export function failure(kind: OneShotFailureKind, code: string): OneShotFailure {
  return { type: 'failure', kind, code, message: messages[kind] };
}

export function projectAttemptFailure({ kind, code, cancelled }: TextGenerationAttemptFailure): OneShotFailure {
  return cancelled ? { type: 'failure', kind, code, message: '已取消生成。' } : failure(kind, code);
}

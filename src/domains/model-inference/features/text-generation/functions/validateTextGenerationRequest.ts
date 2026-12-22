import { TextGenerationPurposeSchema } from '@app/schemas/plugins/inference-worker';
import { TextGenerationFailure, type TextGenerationRequest } from '../definitions/textGeneration';

export const INVALID_TEXT_GENERATION_REQUEST_CODE = 'invalid_request';

/** 与模型准入拒绝一样属于发出请求之前的失败，记账据此不把它算成一次调用。 */
function reject(message: string): never {
  throw new TextGenerationFailure('protocol', INVALID_TEXT_GENERATION_REQUEST_CODE, false, message);
}

export function validateTextGenerationRequest(request: TextGenerationRequest): void {
  if (!request.modelId.trim()) reject('Text generation modelId 不能为空');
  if (!TextGenerationPurposeSchema.safeParse(request.purpose).success) {
    reject('Text generation purpose 只能包含小写字母、数字、下划线和点，长度 1 到 80');
  }
  if (request.messages.length === 0) reject('Text generation messages 不能为空');

  for (const message of request.messages) {
    if (message.role === 'system') {
      if (!message.content.trim()) reject('System message 不能为空');
      continue;
    }
    if (message.content.length === 0) reject('User message content 不能为空');
    for (const block of message.content) {
      if (block.type === 'text' && !block.text.trim()) {
        reject('User text block 不能为空');
      }
      if (block.type === 'image' && block.bytes.byteLength === 0) {
        reject('User image block 不能为空');
      }
    }
  }

  if (request.maxOutputTokens !== undefined && (
    !Number.isInteger(request.maxOutputTokens) || request.maxOutputTokens <= 0
  )) {
    reject('maxOutputTokens 必须是正整数');
  }
}

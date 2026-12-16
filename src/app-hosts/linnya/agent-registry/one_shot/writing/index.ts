import { buildPrompt } from '../../prompt.builder';
import type { OneShotDefinition } from '../definitions';
import { dataTag } from '../shared/dataTag';
import { WRITING_SINGLE_TURN_PROMPT } from './prompt';
import { getCurrentTimeForPromptByDay } from '../../utils/currentTime';

export const writing: OneShotDefinition<'writing'> = {
  systemPrompt() {
    return buildPrompt(WRITING_SINGLE_TURN_PROMPT, {
      // 仅精确到“天”，避免秒级变化导致缓存失效。
      current_time: getCurrentTimeForPromptByDay(),
    });
  },
  userMessage({ instruction, contextBefore, contextAfter }) {
    return [
      dataTag('context_before', contextBefore.trim()),
      dataTag('user_request', instruction.trim()),
      dataTag('context_after', contextAfter.trim()),
    ].join('\n');
  },
  // 写入文档时保留原始缩进、换行和首尾空白。
  processResponse: text => text,
};

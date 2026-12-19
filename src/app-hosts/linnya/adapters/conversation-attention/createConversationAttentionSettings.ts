import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  CONVERSATION_ATTENTION_ENABLED_DEFAULT,
  ConversationAttentionSettingsSchema,
  type ConversationAttentionSettings,
  type ConversationAttentionSettingsSetRequest,
} from '@app/schemas/conversation-attention';
import { isRecord } from '@linnya/foundation';
import type { ConversationAttentionSettingsPort } from '../../application/conversation-attention';

/** 设置随当前 App Server profile 保存；先原子落盘成功再更新内存状态。 */
export function createConversationAttentionSettings(file: string): ConversationAttentionSettingsPort {
  let current: ConversationAttentionSettings = { enabled: CONVERSATION_ATTENTION_ENABLED_DEFAULT };
  try {
    current = ConversationAttentionSettingsSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    if (!isRecord(error) || error.code !== 'ENOENT') throw error;
  }

  return {
    read: () => ({ ...current }),
    write(request: ConversationAttentionSettingsSetRequest): ConversationAttentionSettings {
      const next = ConversationAttentionSettingsSchema.parse({ ...current, ...request });
      if (current.enabled === next.enabled) return { ...current };
      mkdirSync(dirname(file), { recursive: true });
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        writeFileSync(temporary, JSON.stringify(next), { flag: 'wx', mode: 0o600 });
        renameSync(temporary, file);
      } finally {
        rmSync(temporary, { force: true });
      }
      current = next;
      return { ...current };
    },
  };
}

import type Database from 'better-sqlite3';
import type { z } from 'zod';
import { ConversationOptions } from '@app/schemas';
import type { RunDescriptor } from '../../../application/run-resumption';

/**
 * 用户发话时，界面会带上选好的模型、思考档位和各用途模型，后端不另存全局“主模型”。
 * Host 自己起轮（送达答复、派活、叫醒主控）没有界面可问，只能沿用这段对话上一次实际用的选择，
 * 否则对话会悄悄换成目录里的默认模型。
 */
const ModelChoiceSchema = ConversationOptions.pick({
  model_id: true,
  reasoning_effort: true,
  imageGenerationModelId: true,
  modelPurposeSnapshot: true,
}).required({ model_id: true });
export type ConversationModelChoice = z.infer<typeof ModelChoiceSchema>;

/** 与运行接纳同事务。子运行、辅助运行和不请求模型的直接工具调用都不代表用户给这段对话选的模型。 */
export function recordConversationModelChoice(
  db: Database.Database,
  descriptor: RunDescriptor,
  lane: unknown
): void {
  const { request } = descriptor;
  if (descriptor.child || lane !== 'foreground' || !request.model_id) return;
  const choice: ConversationModelChoice = {
    model_id: request.model_id,
    reasoning_effort: request.reasoning_effort ?? undefined,
    imageGenerationModelId: request.imageGenerationModelId,
    modelPurposeSnapshot: request.modelPurposeSnapshot,
  };
  db.prepare(
    `INSERT INTO conversation_model_choices(conversation_id,choice) VALUES(?,?)
    ON CONFLICT(conversation_id) DO UPDATE SET choice=excluded.choice`
  ).run(descriptor.conversationId, JSON.stringify(choice));
}

export function readConversationModelChoice(
  db: Database.Database,
  conversationId: string
): ConversationModelChoice | null {
  const row = db
    .prepare<
      [string],
      { choice: string }
    >('SELECT choice FROM conversation_model_choices WHERE conversation_id=?')
    .get(conversationId);
  return row ? ModelChoiceSchema.parse(JSON.parse(row.choice)) : null;
}

/** 新派出的对话还没有自己的选择，先用派它的那段对话的。在派单事务内调用。 */
export function inheritConversationModelChoice(
  db: Database.Database,
  from: string,
  to: string
): void {
  db.prepare(
    `INSERT INTO conversation_model_choices(conversation_id,choice)
    SELECT ?,choice FROM conversation_model_choices WHERE conversation_id=?`
  ).run(to, from);
}

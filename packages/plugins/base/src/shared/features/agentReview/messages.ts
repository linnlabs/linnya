import { ConversationExternalSenderSchema } from '@app/schemas';
import { z } from 'zod';
import type { BaseRowQuery, BaseVisibleRowGroups } from '../../definitions/rowWindow';

const id = z.string().min(1);
const version = z.int().positive();
const time = z.int().nonnegative();
const reviewState = { version, viewed: z.boolean() };
const cell = z.strictObject({
  columnId: id,
  label: z.string().optional(),
  writtenAt: time,
  ...reviewState,
});
const record = z.strictObject({
  rowId: id,
  title: z.string().optional(),
  kind: z.enum(['added', 'updated', 'deleted']),
  cells: z.array(cell),
  ...reviewState,
});
export const baseAgentGroupSchema = z.strictObject({
  id,
  conversationId: id,
  executor: ConversationExternalSenderSchema.optional(),
  runIds: z.array(id),
  lastWriteAt: time,
  version,
  records: z.array(record),
});
export const baseAgentGroupsSchema = z.array(baseAgentGroupSchema);
export type BaseAgentGroup = z.infer<typeof baseAgentGroupSchema>;
export type BaseAgentRecord = z.infer<typeof record>;
export type BaseAgentCell = z.infer<typeof cell>;

const table = z.strictObject({ containerId: id });
const group = table.extend({ groupId: id, version });
export const agentReviewMessage = z.discriminatedUnion('op', [
  table.extend({ op: z.literal('list') }),
  group.extend({ op: z.literal('view'), rowId: id, columnId: id.optional() }),
  group.extend({ op: z.literal('finish') }),
]);
export const agentReviewChannel = 'base:agent-review';
export const agentReviewChanged = 'base:agent-review-changed';
export const agentReviewChangedSchema = table;

export interface BaseAgentReviewPort {
  orderRows(
    query: Omit<BaseRowQuery, 'group'>,
    rowIds: readonly string[],
    groups?: BaseVisibleRowGroups
  ): Promise<readonly string[]>;
  list(containerId: string): Promise<readonly BaseAgentGroup[]>;
  update(message: Exclude<z.infer<typeof agentReviewMessage>, { op: 'list' }>): Promise<boolean>;
  subscribe(containerId: string, receive: () => void): () => void;
}

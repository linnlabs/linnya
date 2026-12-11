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
export const baseAgentRecordSchema = z.strictObject({
  rowId: id,
  title: z.string().optional(),
  kind: z.enum(['added', 'updated', 'deleted']),
  cells: z.array(cell),
  ...reviewState,
});
export const baseAgentGroupHeaderSchema = z.strictObject({
  id,
  conversationId: id,
  executor: ConversationExternalSenderSchema.optional(),
  runIds: z.array(id),
  lastWriteAt: time,
  version,
});
export const baseAgentGroupSchema = baseAgentGroupHeaderSchema.extend({ records: z.array(baseAgentRecordSchema) });
export type BaseAgentGroupHeader = z.infer<typeof baseAgentGroupHeaderSchema>;
export const baseAgentGroupSummarySchema = baseAgentGroupHeaderSchema.extend({
  counts: z.strictObject({ added: z.int(), updated: z.int(), deleted: z.int(), cells: z.int() }),
});
export const baseAgentGroupSummariesSchema = z.array(baseAgentGroupSummarySchema);
export const baseAgentRecordsSchema = z.array(baseAgentRecordSchema);
export type BaseAgentGroupSummary = z.infer<typeof baseAgentGroupSummarySchema>;
export const REVIEW_PAGE_SIZE = 200;
export type BaseAgentGroup = z.infer<typeof baseAgentGroupSchema>;
export type BaseAgentRecord = z.infer<typeof baseAgentRecordSchema>;
export type BaseAgentCell = z.infer<typeof cell>;

const table = z.strictObject({ containerId: id });
const group = table.extend({ groupId: id, version });
export const agentReviewMessage = z.discriminatedUnion('op', [
  table.extend({ op: z.literal('list') }),
  table.extend({ op: z.literal('page'), groupId: id, offset: z.int().nonnegative() }),
  table.extend({ op: z.literal('rows'), groupId: id, rowIds: z.array(id).max(REVIEW_PAGE_SIZE) }),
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
  list(containerId: string): Promise<readonly BaseAgentGroupSummary[]>;
  page(containerId: string, groupId: string, offset: number): Promise<readonly BaseAgentRecord[]>;
  rows(containerId: string, groupId: string, rowIds: readonly string[]): Promise<readonly BaseAgentRecord[]>;
  update(message: Extract<z.infer<typeof agentReviewMessage>, { op: 'view' | 'finish' }>): Promise<boolean>;
  subscribe(containerId: string, receive: () => void): () => void;
}

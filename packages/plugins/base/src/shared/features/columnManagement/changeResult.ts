import { z } from 'zod';
import type { BaseColumnChangeResult } from '../../definitions/columnOperations';
import { columnSchema } from '../baseDocument/layout';
import { strandedTasksSchema } from '../tasks/messages';
import { fieldOption, rejected, taskRoleSchema } from './messages';

const id = z.string().min(1),
  revision = z.int().nonnegative();

// 回执里带改型后的列，要用布局的列校验；布局又引用 messages 里的字段格式，所以单独成一个文件，不与它互相引用。
const changed = z.strictObject({
  unique: z.boolean().optional(),
  locked: z.boolean().optional(),
  columnId: id,
  revision,
  changeId: id.nullable(),
  options: z.array(fieldOption).optional(),
  column: columnSchema.optional(),
  savedFiltersSkipped: revision.optional(),
  skippedTaskRole: taskRoleSchema.optional(),
  message: id.optional(),
  strandedTasks: strandedTasksSchema.optional(),
  unclaimableOptionIds: z.array(id).optional(),
}) satisfies z.ZodType<BaseColumnChangeResult>;
export const changeResult = z.discriminatedUnion('ok', [
  rejected,
  z.strictObject({ ok: z.literal(true), result: changed }),
]);

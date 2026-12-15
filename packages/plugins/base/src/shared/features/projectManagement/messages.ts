import { z } from 'zod';
export const managementChannel = 'base:project-management';
export const managementChanged = 'base:project-management-changed';
const project = z.strictObject({ projectId: z.string().min(1) });
// other：状态没有类别（选项未分类或留空）的行。它们不属于任何类别，没有这一项就只能在“全部”里找到。
const filter = z.enum(['all', 'waiting', 'todo', 'doing', 'review', 'done', 'canceled', 'other']);
export type ManagementFilter = z.infer<typeof filter>;
export const managementRequest = z.discriminatedUnion('op', [
  project.extend({ op: z.enum(['read', 'count', 'tables']) }),
  project.extend({
    op: z.literal('window'),
    filter,
    start: z.int().nonnegative(),
    limit: z.int().min(1).max(500),
  }),
  project.extend({ op: z.enum(['watch', 'unwatch']), subscriptionId: z.uuid() }),
]);
export const managementPage = z.object({
  tasks: z.array(
    z.object({
      tableId: z.string(),
      table: z.string(),
      rowId: z.string(),
      title: z.string(),
      status: z.string(),
      category: z.string(),
      waiting: z.boolean(),
      note: z.string(),
      assignee: z
        .union([
          z.string(),
          z.strictObject({
            label: z.enum([
              'base.creator.user',
              'base.creator.external',
              'base.management.unknownAssignee',
            ]),
          }),
        ])
        .nullable(),
      due: z.string().nullable(),
      /** 进行中却没有领取者（unclaimed）、待审核却没有交付记录（undelivered）；正常为 null。 */
      stranded: z.enum(['unclaimed', 'undelivered']).nullable(),
    })
  ),
  tables: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      total: z.number(),
      done: z.number().nullable(),
      doing: z.number().nullable(),
      waiting: z.number().nullable(),
      updated: z.number().nullable(),
      creator: z.string().nullable(),
    })
  ),
});
export type ManagementPage = z.infer<typeof managementPage>;

export const managementWindow = z.object({
  start: z.int().nonnegative(),
  total: z.int().nonnegative(),
  rows: managementPage.shape.tasks,
});
export type ManagementWindow = z.infer<typeof managementWindow>;

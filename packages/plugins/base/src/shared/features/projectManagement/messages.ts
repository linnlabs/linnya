import { z } from 'zod';
export const managementChannel = 'base:project-management';
export const managementChanged = 'base:project-management-changed';
const project = z.strictObject({ projectId: z.string().min(1) });
export const managementRequest = z.discriminatedUnion('op', [
  project.extend({ op: z.enum(['read', 'count']) }),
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
      assignee: z.string().nullable(),
      due: z.string().nullable(),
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

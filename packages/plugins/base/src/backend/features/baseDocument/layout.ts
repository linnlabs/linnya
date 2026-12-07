import { ProjectFieldConditionSchema } from '@app/schemas';
import { z } from 'zod';
import { BASE_COLUMN_TYPE_IDS } from '../../../shared/definitions/columnTypes';
import type { BaseView } from '../../../shared/definitions/view';

const id = z.string().min(1);
const name = z.string().trim().min(1);
export const visibleColumnSchema = z.strictObject({
  columnId: id,
  width: z.int().min(64).optional(),
});
export const sortSchema = z.strictObject({ columnId: id, direction: z.enum(['asc', 'desc']) });
export const filterSchema = z.strictObject({
  match: z.enum(['all', 'any']),
  conditions: z.array(ProjectFieldConditionSchema),
});
const order = z.discriminatedUnion('hasSort', [
  z.strictObject({ hasSort: z.literal(false), sorts: z.tuple([]) }),
  z.strictObject({
    hasSort: z.literal(true),
    sorts: z.tuple([sortSchema], sortSchema).refine(items => items.length <= 3),
  }),
]);
const viewSchema = z.strictObject({
  id,
  name,
  type: z.enum(['grid', 'kanban', 'gallery']),
  visibleColumns: z.array(visibleColumnSchema),
  filter: filterSchema,
  order,
  group: z
    .strictObject({ columnId: id, dateUnit: z.enum(['day', 'week', 'month']).optional() })
    .nullable(),
  rowHeight: z.union([z.literal(36), z.literal(56), z.literal(88)]),
}) satisfies z.ZodType<BaseView>;

// 绑定已有字段只描述本表的呈现；选项名称和存储类型仍由字段所有者解释。
const columnSchema = z
  .strictObject({
    columnId: id,
    type: z.enum(BASE_COLUMN_TYPE_IDS),
    label: name.optional(),
    settings: z
      .strictObject({
        multiline: z.boolean().optional(),
        decimalPlaces: z.int().min(0).max(20).optional(),
      })
      .optional(),
  })
  .refine(
    col =>
      (col.settings?.multiline === undefined || col.type === 'text') &&
      (col.settings?.decimalPlaces === undefined || col.type === 'number'),
    '列设置与显示类型不符'
  );
export type BaseColumn = z.infer<typeof columnSchema>;
const viewPatch = viewSchema.omit({ id: true }).partial();
export const viewChangeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('add'), view: viewSchema }),
  z.strictObject({
    kind: z.literal('update'),
    id,
    patch: viewPatch.refine(v => Object.keys(v).length > 0),
  }),
  z.strictObject({ kind: z.literal('remove'), id }),
]);
export type ViewChange = z.infer<typeof viewChangeSchema>;
export const layoutSchema = z
  .strictObject({
    formatVersion: z.literal(2),
    revision: z.int().nonnegative(),
    columns: z.array(columnSchema),
    views: z.array(viewSchema),
  })
  .superRefine((layout, ctx) => {
    const check = (valid: boolean, message: string) => {
      if (!valid) ctx.addIssue({ code: 'custom', message });
    };
    const fields = new Map(layout.columns.map(c => [c.columnId, c]));
    check(fields.size === layout.columns.length, '字段绑定重复');
    check(new Set(layout.views.map(v => v.id)).size === layout.views.length, '视图 ID 重复');
    for (const view of layout.views) {
      const visible = view.visibleColumns.map(c => c.columnId),
        sorts = view.order.sorts.map(s => s.columnId);
      check(
        new Set(visible).size === visible.length && new Set(sorts).size === sorts.length,
        '视图中列重复'
      );
      const refs = [...visible, ...sorts, ...view.filter.conditions.map(c => c.field)];
      if (view.group) refs.push(view.group.columnId);
      check(
        refs.every(field => fields.has(field)),
        `视图 ${view.id} 引用了未绑定的字段`
      );
      if (view.group?.dateUnit)
        check(
          ['date', 'datetime'].includes(fields.get(view.group.columnId)?.type ?? ''),
          '按日期分组需要日期列'
        );
    }
  });
export type BaseLayout = z.infer<typeof layoutSchema>;
export function applyViewChange(layout: BaseLayout, change: ViewChange) {
  if (change.kind === 'add') return [...layout.views, change.view];
  if (!layout.views.some(v => v.id === change.id)) throw new Error('找不到目标视图。');
  if (change.kind === 'remove') return layout.views.filter(v => v.id !== change.id);
  return layout.views.map(v => (v.id === change.id ? { ...v, ...change.patch } : v));
}

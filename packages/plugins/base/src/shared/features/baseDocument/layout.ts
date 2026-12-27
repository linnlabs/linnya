import { generationDefinition } from '../generation/messages';
import { columnIngestSourceSchema } from '../ingest/messages';
import { fieldOption, columnFormat, acceptsColumnFormat, taskRoleSchema } from '../columnManagement/messages';
import { sortSchema } from '../rowWindow/messages';
import { filterSchema, filterFields } from '../rowWindow/conditions';
import { z } from 'zod';
import { BASE_CHOICE_DISPLAYS } from '../../definitions/columnOperations';
import { BASE_COLUMN_TYPE_IDS, dateStorageOf } from '../../definitions/columnTypes';
import { BASE_GROUP_ORDERS, BASE_ROW_HEIGHTS, BASE_STATISTICS, type BaseView } from '../../definitions/view';

const id = z.string().min(1);
const name = z.string().trim().min(1);
export const visibleColumnSchema = z.strictObject({
  columnId: id,
  width: z.int().min(64).optional(),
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
  coverColumnId: id.nullable().optional(),
  visibleColumns: z.array(visibleColumnSchema),
  columnSlots: z.array(visibleColumnSchema).optional(),
  collapsedGroupKeys: z.array(z.string()).optional(),
  statistics: z.record(id, z.enum(BASE_STATISTICS)).optional(),
  filter: filterSchema,
  order,
  group: z
    .strictObject({
      columnId: id,
      dateUnit: z.enum(['day', 'week', 'month']).optional(),
      order: z.enum(BASE_GROUP_ORDERS).optional(),
    })
    .nullable(),
  invalidReferences: z
    .array(
      z.strictObject({ columnId: id, label: name, usage: z.enum(['filter', 'sort', 'group']) })
    )
    .optional(),
  findText: z.string().optional(),
  rowHeight: z.literal(BASE_ROW_HEIGHTS),
  frozenColumnCount: z.int().positive().optional(),
}) satisfies z.ZodType<BaseView>;

// 撤回凭据与布局共用同一份列属性，避免验收选项与用途分开恢复。
export const taskColumnSettings = z.strictObject({
  taskRole: taskRoleSchema.optional(),
  acceptance: z.strictObject({ passedId: id, rejectedId: id }).optional(),
  unclaimableOptionIds: z.array(id).min(1).optional(),
});
// 绑定已有字段只描述本表的呈现；选项名称和存储类型仍由字段所有者解释。
export const columnSchema = z
  .strictObject({
    columnId: id,
    tagId: id.optional(),
    targetTagId: id.optional(),
    choiceDisplay: z.enum(BASE_CHOICE_DISPLAYS).optional(),
    // 旧键：只有状态与单选共用存储时记的显示方式。新写入一律用 displayType，读取两者都认。
    selectStyle: z.enum(['status', 'select']).optional(),
    // 本表最近选定的显示类型，跨存储改型保留，撤回改型时据此回到原来的显示（例如货币）。
    displayType: z.enum(BASE_COLUMN_TYPE_IDS).optional(),
    options: z.array(fieldOption).optional(),
    type: z.enum(BASE_COLUMN_TYPE_IDS),
    label: name.optional(),
    // 旧表用创建时的字段名识别默认标题，保留它才能正确显示旧表及其副本。
    defaultTitleFieldName: name.optional(),
    generation: generationDefinition.optional(),
    settings: columnFormat.optional(),
    // 列权限只在关掉时存：缺省就是允许 Agent 编辑，旧表不用迁移。
    agentEditable: z.literal(false).optional(),
    // 仅活动布局投影这个只读标志，约束由宿主记录层持有。
    unique: z.literal(true).optional(),
    // 仅活动布局投影这个只读来源锁定，规则由插件自有表持有。
    ingestSource: columnIngestSourceSchema.optional(),
    ...taskColumnSettings.shape,
  })
  .refine(
    col => !col.settings || acceptsColumnFormat(col.type, col.settings),
    '列设置与显示类型不符。'
  );
export type BaseColumn = z.infer<typeof columnSchema>;
const editableView = viewSchema.omit({ invalidReferences: true, columnSlots: true });
export const newViewSchema = editableView.partial({ visibleColumns: true });
export const viewSettingsSchema = editableView
  .pick({
    collapsedGroupKeys: true,
    statistics: true,
    filter: true,
    order: true,
    group: true,
    findText: true,
    rowHeight: true,
    frozenColumnCount: true,
    coverColumnId: true,
    visibleColumns: true,
  })
  .partial();
export type ViewSettings = Partial<
  Pick<
    BaseView,
    | 'collapsedGroupKeys'
    | 'statistics'
    | 'filter'
    | 'order'
    | 'group'
    | 'findText'
    | 'coverColumnId'
    | 'visibleColumns'
    | 'rowHeight'
    | 'frozenColumnCount'
  >
>;
/** 视图的新顺序：全部视图 ID。 */
export const viewOrderSchema = z.array(id);
/** 视图修改至少要改一项；命令行的视图文件也按它校验。 */
export const viewPatchSchema = editableView
  .omit({ id: true })
  .partial()
  .refine(v => Object.keys(v).length > 0, '请至少修改一项设置。');
export const viewChangeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('add'), view: editableView }),
  z.strictObject({
    kind: z.literal('update'),
    id,
    patch: viewPatchSchema,
  }),
  z.strictObject({ kind: z.literal('reorder'), ids: viewOrderSchema }),
  z.strictObject({ kind: z.literal('remove'), id }),
  z.strictObject({ kind: z.literal('duplicate'), id, newId: id, name }),
]);
export type ViewChange = z.infer<typeof viewChangeSchema>;
const layoutObject = z.strictObject({
  tableTagId: id.optional(),
  formatVersion: z.literal(2),
  revision: z.int().nonnegative(),
  columns: z.array(columnSchema),
  views: z.array(viewSchema),
});
function validateLayout(stored: boolean) {
  return layoutObject.superRefine((layout, ctx) => {
    const check = (valid: boolean, message: string) => {
      if (!valid) ctx.addIssue({ code: 'custom', message });
    };
    if (stored) {
      check(layout.columns.every(c => c.unique === undefined), '唯一约束不可写入文档布局。');
      check(layout.columns.every(c => c.ingestSource === undefined), '录入来源锁定不可写入文档布局。');
    }
    const roles = layout.columns.flatMap(c => c.taskRole ?? []);
    check(new Set(roles).size === roles.length, '每种任务列仅可添加一次。');
    for (const col of layout.columns) {
      check((col.taskRole === 'acceptance') === !!col.acceptance, '验收列须指定通过和未通过的选项。');
      check(!col.unclaimableOptionIds || col.taskRole === 'status', '仅任务状态列可设置待分诊。');
    }
    const fields = new Map(layout.columns.map(c => [c.columnId, c]));
    check(fields.size === layout.columns.length, '存在重复的字段绑定。');
    check(new Set(layout.views.map(v => v.id)).size === layout.views.length, '视图 ID 重复。');
    for (const view of layout.views) {
      const visible = view.visibleColumns.map(c => c.columnId),
        sorts = view.order.sorts.map(s => s.columnId);
      check(
        new Set(visible).size === visible.length && new Set(sorts).size === sorts.length,
        '视图中存在重复列。'
      );
      const refs = [...visible, ...sorts, ...filterFields(view.filter)];
      if (view.coverColumnId) {
        const cover = fields.get(view.coverColumnId);
        check(
          view.type === 'gallery' && (cover?.type === 'image' || (stored && Boolean(cover?.tagId))),
          '画廊封面须使用本表的图片列。'
        );
      }
      if (view.group) refs.push(view.group.columnId);
      check(
        refs.every(field => fields.has(field)),
        `视图“${view.name}”引用了未绑定的字段。`
      );
      if (view.group?.dateUnit)
        check(
          (stored && Boolean(fields.get(view.group.columnId)?.tagId)) ||
            dateStorageOf(fields.get(view.group.columnId)?.type) !== null,
          '按日期分组需要日期列。'
        );
    }
  });
}
// 共享字段可由其他入口改型。旧布局保留原分组，新的视图编辑必须按当前存储校验。
export const storedLayoutSchema = validateLayout(true);
export const layoutSchema = validateLayout(false);
export type BaseLayout = z.infer<typeof layoutSchema>;

export const emptyContentSchema = z.strictObject({
  tableTagId: id.optional(),
  formatVersion: z.literal(1),
  views: z.tuple([]),
});
export const storedContentSchema = z.union([emptyContentSchema, storedLayoutSchema]);
export const contentSchema = z.union([emptyContentSchema, layoutSchema]);
export function documentLayout(content: z.infer<typeof contentSchema>): BaseLayout {
  return content.formatVersion === 2
    ? content
    : { ...content, formatVersion: 2, revision: 0, columns: [], views: [] };
}

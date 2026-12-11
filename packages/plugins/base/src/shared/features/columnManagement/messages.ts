import { settingsInputSchema } from '../generation/messages';
import { z } from 'zod';
import {
  SEMANTIC_OPTION_CATEGORIES,
  SEMANTIC_OPTION_COLORS,
} from '@app/schemas/semantic-field-values';
import { BASE_COLUMN_TYPE_IDS } from '../../definitions/columnTypes';
import { BASE_CHOICE_DISPLAYS, BASE_COLUMN_ROLES } from '../../definitions/columnOperations';
import type {
  BaseColumnMutation,
  BaseColumnPreview,
  BaseColumnTypeTarget,
  BaseColumnChangeResult,
} from '../../definitions/columnOperations';

// 同一错误码也用于改名和改类型。CLI 保留可读原因，界面只为副本被引用的情况提示移除引用。
export const duplicateColumnInUseMessage = '复制出的列仍在其他设置中使用，请先移除对这列的引用。';

const id = z.string().min(1),
  name = z.string().trim().min(1),
  revision = z.int().nonnegative();
const type = z.enum(BASE_COLUMN_TYPE_IDS);
export const newOption = z.strictObject({
  name,
  category: z.enum(SEMANTIC_OPTION_CATEGORIES).nullish(),
  color: z.enum(SEMANTIC_OPTION_COLORS).nullish(),
});
export const fieldOption = newOption.extend({ id });
const target = z.strictObject({ containerId: id, columnId: id, tagId: id.optional() });
export const typeTarget = target.extend({ type }) satisfies z.ZodType<BaseColumnTypeTarget>;
export const confirmation = z.object({
  type,
  expectedLayoutRevision: revision,
  definitionRevision: revision,
  impactKey: id,
});
export const columnFormat = z.strictObject({
  multiline: z.boolean().optional(),
  decimalPlaces: z.int().min(0).max(20).optional(),
  useGrouping: z.boolean().optional(),
  prefix: z.string().optional(),
  suffix: z.string().optional(),
});
// 格式跟随本表的呈现类型，外部改型时会按新的类型重新投影。
export function acceptsColumnFormat(type: string, settings: z.infer<typeof columnFormat>) {
  return Object.keys(settings).every(key =>
    key === 'multiline' ? type === 'text' : type === 'number'
  );
}
const version = { expectedLayoutRevision: revision };
export const createSpec = z.strictObject({
  tagId: id.optional(),
  targetTableId: id.optional(),
  anyTarget: z.literal(true).optional(),
  viewId: id.nullable().default(null),
  placement: z.strictObject({ anchorColumnId: id, side: z.enum(['left', 'right']) }).optional(),
  type,
  name,
  options: z.array(newOption).optional(),
  allowSimilar: z.boolean().optional(),
});
export const mutation = z.discriminatedUnion('kind', [
  createSpec.extend({
    kind: z.literal('create'),
    containerId: id,
    generation: settingsInputSchema.optional(),
    ...version,
  }),
  target.extend({
    kind: z.literal('rename'),
    name,
    allowSimilar: z.boolean().optional(),
    ...version,
  }),
  target.extend({
    kind: z.literal('display'),
    choiceDisplay: z.enum(BASE_CHOICE_DISPLAYS),
    ...version,
  }),
  target.extend({ kind: z.literal('format'), settings: columnFormat, ...version }),
  target.extend({ kind: z.literal('duplicate'), viewId: id, allowSimilar: z.boolean().optional(), ...version }),
  target.extend({ kind: z.literal('remove'), ...version }),
  target.extend({
    kind: z.literal('options'),
    options: z.array(newOption.extend({ id: id.optional() })),
    ...version,
  }),
  typeTarget.extend({ kind: z.literal('confirm'), confirmation, ...version }),
  z.strictObject({ kind: z.literal('undo'), containerId: id, changeId: id, ...version }),
]) satisfies z.ZodType<BaseColumnMutation>;
const roleTarget = z.strictObject({ containerId: id, tagId: id.optional() });
export const rolePatch = z.partialRecord(z.enum(BASE_COLUMN_ROLES), id.nullable());
export const columnMessage = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('columnTags'), request: z.strictObject({ containerId: id }) }),
  z.strictObject({ op: z.literal('columnRoles'), request: roleTarget }),
  z.strictObject({
    op: z.literal('columnSetRoles'),
    request: roleTarget.extend({ ...version, roles: rolePatch }),
  }),
  z.strictObject({ op: z.literal('columnPreview'), request: typeTarget }),
  z.strictObject({ op: z.literal('columnChange'), request: mutation }),
]);
export const tagsResult = z.strictObject({
  ok: z.literal(true),
  result: z.array(z.strictObject({ id, name })),
});
export type ColumnMessage = z.infer<typeof columnMessage>;
const preview = confirmation.extend({
  affected: revision,
  cleared: revision,
  samples: z.array(
    z.strictObject({
      object: z.strictObject({ kind: z.enum(['document', 'record']), id }),
      from: z.string(),
      to: z.string().nullable(),
    })
  ),
}) satisfies z.ZodType<BaseColumnPreview>;
const changed = z.strictObject({
  columnId: id,
  revision,
  changeId: id.nullable(),
  options: z.array(fieldOption).optional(),
  savedFiltersSkipped: revision.optional(),
  removedBindings: z.array(z.strictObject({ role: id, fieldId: id })).optional(),
}) satisfies z.ZodType<BaseColumnChangeResult>;
const rejected = z.strictObject({ ok: z.literal(false), code: id, message: id });
export const previewResult = z.discriminatedUnion('ok', [
  rejected,
  z.strictObject({ ok: z.literal(true), result: preview }),
]);
export const changeResult = z.discriminatedUnion('ok', [
  rejected,
  z.strictObject({ ok: z.literal(true), result: changed }),
]);

const roles = z.record(id, id);
export const rolesResult = z.discriminatedUnion('ok', [
  rejected,
  z.strictObject({ ok: z.literal(true), result: roles }),
]);
export const setRolesResult = z.discriminatedUnion('ok', [
  rejected,
  z.strictObject({ ok: z.literal(true), result: z.strictObject({ roles, revision }) }),
]);

/** 只把列菜单的预览、确认和撤回交给字段线程，布局与字段沿用同一个事务。 */
type ChangeMessage = Extract<ColumnMessage, { op: 'columnChange' }>;
type ColumnFieldWork = Extract<ColumnMessage, { op:'columnPreview' }>
  | (ChangeMessage & { request: Extract<ChangeMessage['request'], { kind:'confirm' | 'undo' }> });
export function isColumnFieldWork(message: ColumnMessage): message is ColumnFieldWork {
  return message.op === 'columnPreview' || (message.op === 'columnChange' &&
    (message.request.kind === 'confirm' || message.request.kind === 'undo'));
}

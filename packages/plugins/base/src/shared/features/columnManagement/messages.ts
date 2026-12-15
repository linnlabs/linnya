import { settingsInputSchema } from '../generation/messages';
import { z } from 'zod';
import {
  SEMANTIC_OPTION_CATEGORIES,
  SEMANTIC_OPTION_COLORS,
} from '@app/schemas/semantic-field-values';
import {
  BASE_COLUMN_FORMAT_KEYS,
  BASE_COLUMN_TYPE_IDS,
  type BaseColumnTypeId,
} from '../../definitions/columnTypes';
import {
  BASE_AFFIX_MAX_LENGTH,
  BASE_AUTONUMBER_DIGITS_RANGE,
  BASE_DECIMAL_PLACES_RANGE,
  BASE_CHOICE_DISPLAYS,
  BASE_COLOR_DISPLAYS,
  BASE_COLUMN_ROLES,
  BASE_CURRENCY_CODES,
  BASE_DATE_FORMATS,
  BASE_PERCENT_DISPLAYS,
  BASE_RATING_ICONS,
  BASE_RATING_MAX_RANGE,
  BASE_RECURRENCE_DISPLAYS,
  BASE_TIME_FORMATS,
  BASE_URL_DISPLAYS,
} from '../../definitions/columnOperations';
import type {
  BaseColumnFormat,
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
/** 整列选项的新顺序与内容：带 id 的是保留的旧选项，不带的是新加的。 */
export const optionsPatch = z.array(newOption.extend({ id: id.optional() }));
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
  decimalPlaces: z
    .int()
    .min(BASE_DECIMAL_PLACES_RANGE.min)
    .max(BASE_DECIMAL_PLACES_RANGE.max)
    .optional(),
  useGrouping: z.boolean().optional(),
  prefix: z.string().max(BASE_AFFIX_MAX_LENGTH).optional(),
  suffix: z.string().max(BASE_AFFIX_MAX_LENGTH).optional(),
  currency: z.enum(BASE_CURRENCY_CODES).optional(),
  ratingMax: z.int().min(BASE_RATING_MAX_RANGE.min).max(BASE_RATING_MAX_RANGE.max).optional(),
  digits: z
    .int()
    .min(BASE_AUTONUMBER_DIGITS_RANGE.min)
    .max(BASE_AUTONUMBER_DIGITS_RANGE.max)
    .optional(),
  abbreviate: z.boolean().optional(),
  dateFormat: z.enum(BASE_DATE_FORMATS).optional(),
  timeFormat: z.enum(BASE_TIME_FORMATS).optional(),
  percentDisplay: z.enum(BASE_PERCENT_DISPLAYS).optional(),
  ratingIcon: z.enum(BASE_RATING_ICONS).optional(),
  urlDisplay: z.enum(BASE_URL_DISPLAYS).optional(),
  colorDisplay: z.enum(BASE_COLOR_DISPLAYS).optional(),
  recurrenceDisplay: z.enum(BASE_RECURRENCE_DISPLAYS).optional(),
}) satisfies z.ZodType<BaseColumnFormat>;
// 格式跟随本表的呈现类型，外部改型时会按新的类型重新投影。各类型能带的键见 BASE_COLUMN_FORMAT_KEYS。
export function acceptsColumnFormat(type: BaseColumnTypeId, settings: z.infer<typeof columnFormat>) {
  const allowed: readonly string[] = BASE_COLUMN_FORMAT_KEYS[type];
  return Object.keys(settings).every(key => allowed.includes(key));
}
const version = { expectedLayoutRevision: revision };
const relationTarget = { targetTableId: id.optional(), anyTarget: z.literal(true).optional() };
export const createSpec = z.strictObject({
  tagId: id.optional(),
  ...relationTarget,
  viewId: id.nullable().default(null),
  placement: z.strictObject({ anchorColumnId: id, side: z.enum(['left', 'right']) }).optional(),
  type,
  name,
  options: z.array(newOption).optional(),
  // 建列时一并保存的显示设置；是否适用于该类型由建列时核对（refine 过的对象不能再 extend）。
  settings: columnFormat.optional(),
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
  target.extend({ kind: z.literal('options'), options: optionsPatch, ...version }),
  typeTarget.extend({ kind: z.literal('confirm'), confirmation, ...relationTarget, ...version }),
  z.strictObject({ kind: z.literal('undo'), containerId: id, changeId: id, ...version }),
  target.extend({ kind: z.literal('unique'), unique: z.boolean(), ...version }),
  target.extend({ kind: z.literal('agentAccess'), agentEditable: z.boolean(), ...version }),
  target.extend({
    kind: z.literal('claimability'),
    unclaimableOptionIds: z.array(id),
    ...version,
  }),
  target.extend({
    kind: z.literal('approvalGate'),
    value: z.union([id, z.literal(true)]).nullable(),
    ...version,
  }),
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
  unique: z.boolean().optional(),
  columnId: id,
  revision,
  changeId: id.nullable(),
  options: z.array(fieldOption).optional(),
  savedFiltersSkipped: revision.optional(),
  removedBindings: z.array(z.strictObject({ role: id, fieldId: id })).optional(),
}) satisfies z.ZodType<BaseColumnChangeResult>;
export const duplicateValues = z.strictObject({
  fieldId: id, count: revision,
  samples: z.array(z.strictObject({ value: z.string(), rowId: id, conflictId: id })),
});
const rejected = z.strictObject({ ok: z.literal(false), code: id, message: id, duplicates: duplicateValues.optional() });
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
  z.strictObject({
    ok: z.literal(true),
    result: z.strictObject({
      roles,
      revision,
      strandedTasks: z
        .strictObject({ doing: z.int(), review: z.int(), message: z.string() })
        .optional(),
    }),
  }),
]);

/** 把可能扫描整列的唯一约束、预览、确认和撤回交给字段线程，布局与字段沿用同一个事务。 */
type ChangeMessage = Extract<ColumnMessage, { op: 'columnChange' }>;
type ColumnFieldWork = Extract<ColumnMessage, { op:'columnPreview' }>
  | (ChangeMessage & { request: Extract<ChangeMessage['request'], { kind:'confirm' | 'undo' | 'unique' }> });
export function isColumnFieldWork(message: ColumnMessage): message is ColumnFieldWork {
  return message.op === 'columnPreview' || (message.op === 'columnChange' &&
    (message.request.kind === 'confirm' || message.request.kind === 'undo' || message.request.kind === 'unique'));
}

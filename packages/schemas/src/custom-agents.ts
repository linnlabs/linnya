/// <reference lib="es2022.intl" />
import { NonEmptyStringSchema, NonNegativeIntegerSchema, TrimmedStringSchema } from './scalar-schemas';
import * as z from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema, TrimmedStringSchema } from './scalar-schemas';

export const CUSTOM_AGENT_NAME_MAX_LENGTH = 40;
export const CUSTOM_AGENT_DESCRIPTION_MAX_LENGTH = 200;
export const CUSTOM_AGENT_SYSTEM_PROMPT_MAX_LENGTH = 40_000;
export const CUSTOM_AGENT_ICON_TEXT_MAX_GRAPHEMES = 2;
/** 从“全选”里取消一项会存下其余全部名字，上限要高于用户可能安装的技能数。 */
export const CUSTOM_AGENT_MAX_SELECTED_SKILLS = 200;
export const CUSTOM_AGENT_MAX_PROJECTS = 50;
/** 软删除后可以恢复的窗口（天/毫秒），也是过期清理的等待期，前后端共用。 */
export const CUSTOM_AGENT_RESTORE_WINDOW_DAYS = 30;
export const CUSTOM_AGENT_RESTORE_WINDOW_MS = CUSTOM_AGENT_RESTORE_WINDOW_DAYS * 24 * 60 * 60 * 1000;

/** 名称比较前统一折叠：Unicode NFKC、去首尾空白、转小写，前后端共用。 */
export function customAgentNameKey(name: string): string {
  return name.normalize('NFKC').trim().toLowerCase();
}

const IdSchema = TrimmedStringSchema;
const CustomAgentNameSchema = z
  .string()
  .trim()
  .min(1, { error: 'Agent 名称不能为空' })
  .max(CUSTOM_AGENT_NAME_MAX_LENGTH, { error: `Agent 名称最多 ${CUSTOM_AGENT_NAME_MAX_LENGTH} 个字符` })
  .refine(value => !/\p{Cc}/u.test(value), { error: 'Agent 名称不能包含换行或控制字符' });

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** 按用户看到的字数算：一个表情可能由多个码位组成。 */
function countGraphemes(value: string): number {
  return Array.from(graphemeSegmenter.segment(value)).length;
}

/** 名称的第一个字；界面与 CLI 新建 Agent 共用同一条默认规则。 */
export function defaultCustomAgentIcon(name: string): CustomAgentIcon {
  const first = Array.from(graphemeSegmenter.segment(name.trim()))[0]?.segment;
  if (!first) throw new Error('Agent 名称不能为空');
  return { kind: 'text', text: first };
}

/** 八种实体头像色相，顺序固定；合同只存色相不存色值，主题各自取值。 */
export const CustomAgentHueSchema = z.enum(['gray', 'teal', 'blue', 'violet', 'rose', 'orange', 'amber', 'olive']);
export type CustomAgentHue = z.infer<typeof CustomAgentHueSchema>;

/** 背景的浅、深两档：soft 为浅色底，solid 为深色底。 */
export const CustomAgentColorToneSchema = z.enum(['soft', 'solid']);
export type CustomAgentColorTone = z.infer<typeof CustomAgentColorToneSchema>;

/**
 * 实体头像配色：background 是背景色相，tone 是背景的浅、深两档；
 * glyph 是图标或文字的颜色，null 表示跟随背景（浅底用同色，深底用白色）。
 * 只存色相不存色值，这样浅色、深色主题各自取值，任何组合都看得清。
 */
export const CustomAgentColorSchema = z.strictObject({
  background: CustomAgentHueSchema,
  tone: CustomAgentColorToneSchema,
  glyph: CustomAgentHueSchema.nullable(),
});
export type CustomAgentColor = z.infer<typeof CustomAgentColorSchema>;

/** 彩色候选保持合同顺序，gray 只在用户明确选择时使用。 */
const DEFAULT_COLOR_CANDIDATES: readonly CustomAgentHue[] = ['teal', 'blue', 'violet', 'rose', 'orange', 'amber', 'olive'];

/**
 * 按 background 计数，从七种彩色里挑现有 Agent 用得最少的；并列取合同靠前的，不自动用 gray。
 * 传入的是所有现有自定义 Agent 的颜色，界面和 CLI 新建 Agent 时复用这条规则。
 */
export function defaultCustomAgentColor(usedColors: readonly CustomAgentColor[]): CustomAgentColor {
  const counts = new Map<CustomAgentHue, number>(DEFAULT_COLOR_CANDIDATES.map(hue => [hue, 0]));
  for (const color of usedColors) {
    const count = counts.get(color.background);
    if (count !== undefined) counts.set(color.background, count + 1);
  }
  let selected: CustomAgentHue = DEFAULT_COLOR_CANDIDATES[0];
  let selectedCount = counts.get(selected) ?? 0;
  for (const hue of DEFAULT_COLOR_CANDIDATES.slice(1)) {
    const count = counts.get(hue) ?? 0;
    if (count < selectedCount) {
      selected = hue;
      selectedCount = count;
    }
  }
  return { background: selected, tone: 'soft', glyph: null };
}

/**
 * 只记“用哪个内置图标、哪位手绘人物，或一两个字”，不存图形内容。
 * 手绘人物自带颜色，只有背景可选（浅色底，null 表示无背景），所以背景存在这里，不用 CustomAgentColor；
 * 两者分开存，在图标和人物之间来回换时，原来的配色不会丢。
 */
export const CustomAgentIconSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('builtin'), id: IdSchema }),
  z.strictObject({ kind: z.literal('portrait'), id: IdSchema, background: CustomAgentHueSchema.nullable() }),
  z.strictObject({
    kind: z.literal('text'),
    text: z.string().trim().min(1, { error: '图标文字不能为空' }).refine(
      value => countGraphemes(value) <= CUSTOM_AGENT_ICON_TEXT_MAX_GRAPHEMES,
      { error: `图标文字最多 ${CUSTOM_AGENT_ICON_TEXT_MAX_GRAPHEMES} 个字` },
    ),
  }),
]);
export type CustomAgentIcon = z.infer<typeof CustomAgentIconSchema>;

const SkillNameSchema = NonEmptyStringSchema;

export const CustomAgentSkillsSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('all') }),
  z.strictObject({ mode: z.literal('none') }),
  z.strictObject({
    mode: z.literal('selected'),
    names: z.array(SkillNameSchema)
      .min(1)
      .max(CUSTOM_AGENT_MAX_SELECTED_SKILLS)
      .refine(names => new Set(names).size === names.length, { error: 'Skill 名称不能重复' }),
  }),
]);
export type CustomAgentSkills = z.infer<typeof CustomAgentSkillsSchema>;

export const CustomAgentModelSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('inherit') }),
  z.strictObject({ kind: z.literal('fixed'), modelConfigId: IdSchema }),
]);
export type CustomAgentModel = z.infer<typeof CustomAgentModelSchema>;

export const CustomAgentPermissionCapSchema = z.enum(['inherit', 'standard', 'read_only']);
export type CustomAgentPermissionCap = z.infer<typeof CustomAgentPermissionCapSchema>;

export const CustomAgentDefinitionSchema = z.strictObject({
  name: CustomAgentNameSchema,
  description: NonEmptyStringSchema
    .max(CUSTOM_AGENT_DESCRIPTION_MAX_LENGTH, { error: `说明最多 ${CUSTOM_AGENT_DESCRIPTION_MAX_LENGTH} 个字符` }),
  systemPrompt: NonEmptyStringSchema
    .max(CUSTOM_AGENT_SYSTEM_PROMPT_MAX_LENGTH, { error: `系统提示词最多 ${CUSTOM_AGENT_SYSTEM_PROMPT_MAX_LENGTH} 个字符` }),
  icon: CustomAgentIconSchema,
  color: CustomAgentColorSchema,
  skills: CustomAgentSkillsSchema,
  model: CustomAgentModelSchema,
  permissionCap: CustomAgentPermissionCapSchema,
  invocable: z.boolean(),
  canDelegate: z.boolean(),
  projectIds: z.array(IdSchema)
    .max(CUSTOM_AGENT_MAX_PROJECTS)
    .refine(ids => new Set(ids).size === ids.length, { error: '项目不能重复' }),
});
export type CustomAgentDefinition = z.infer<typeof CustomAgentDefinitionSchema>;

/** 定义里的字段名，按合同顺序；版本对比和改动卡片共用同一份。 */
export const CustomAgentFieldSchema = CustomAgentDefinitionSchema.keyof();

const EpochMsSchema = NonNegativeIntegerSchema;
const VersionSchema = z.number().int().min(1);

export const CustomAgentSchema = z.strictObject({
  id: IdSchema,
  version: VersionSchema,
  definition: CustomAgentDefinitionSchema,
  createdAt: EpochMsSchema,
  updatedAt: EpochMsSchema,
  deletedAt: EpochMsSchema.nullable(),
});
export type CustomAgent = z.infer<typeof CustomAgentSchema>;

export const CustomAgentChangeActorSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('user') }),
  z.strictObject({
    kind: z.literal('agent'),
    /** null 表示默认 Agent，与其他运行记录约定一致。 */
    agentId: IdSchema.nullable(),
    conversationId: IdSchema,
    runId: IdSchema,
  }),
  z.strictObject({
    kind: z.literal('external'),
    name: z.string().nullable(),
  }),
]);
export type CustomAgentChangeActor = z.infer<typeof CustomAgentChangeActorSchema>;

export const CustomAgentVersionSchema = z.strictObject({
  agentId: IdSchema,
  version: VersionSchema,
  definition: CustomAgentDefinitionSchema,
  changedBy: CustomAgentChangeActorSchema,
  createdAt: EpochMsSchema,
  restoredFrom: VersionSchema.nullable(),
});
export type CustomAgentVersion = z.infer<typeof CustomAgentVersionSchema>;

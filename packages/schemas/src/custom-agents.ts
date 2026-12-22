import * as z from 'zod';

export const CUSTOM_AGENT_NAME_MAX_LENGTH = 40;
export const CUSTOM_AGENT_DESCRIPTION_MAX_LENGTH = 200;
export const CUSTOM_AGENT_SYSTEM_PROMPT_MAX_LENGTH = 40_000;
export const CUSTOM_AGENT_ICON_TEXT_MAX_GRAPHEMES = 2;
export const CUSTOM_AGENT_MAX_SELECTED_SKILLS = 50;
export const CUSTOM_AGENT_MAX_PROJECTS = 50;
/** 软删除后可以恢复的窗口（天/毫秒），也是过期清理的等待期，前后端共用。 */
export const CUSTOM_AGENT_RESTORE_WINDOW_DAYS = 30;
export const CUSTOM_AGENT_RESTORE_WINDOW_MS = CUSTOM_AGENT_RESTORE_WINDOW_DAYS * 24 * 60 * 60 * 1000;

/** 名称比较前统一折叠：Unicode NFKC、去首尾空白、转小写，前后端共用。 */
export function customAgentNameKey(name: string): string {
  return name.normalize('NFKC').trim().toLowerCase();
}

const IdSchema = z.string().trim().min(1);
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

/** 彩色候选保持合同顺序，gray 只在用户明确选择时使用。 */
const DEFAULT_COLOR_CANDIDATES = ['teal', 'blue', 'violet', 'rose', 'orange', 'amber', 'olive'] as const;

/**
 * 从七种彩色里挑现有 Agent 用得最少的；并列取合同靠前的，不自动用 gray。
 * 传入的是所有现有自定义 Agent 的颜色，界面以后新建 Agent 时也复用这条规则。
 */
export function defaultCustomAgentColor(usedColors: readonly CustomAgentColor[]): CustomAgentColor {
  const counts = new Map<CustomAgentColor, number>(DEFAULT_COLOR_CANDIDATES.map(color => [color, 0]));
  for (const color of usedColors) {
    const count = counts.get(color);
    if (count !== undefined) counts.set(color, count + 1);
  }
  let selected: CustomAgentColor = DEFAULT_COLOR_CANDIDATES[0];
  let selectedCount = counts.get(selected) ?? 0;
  for (const color of DEFAULT_COLOR_CANDIDATES.slice(1)) {
    const count = counts.get(color) ?? 0;
    if (count < selectedCount) {
      selected = color;
      selectedCount = count;
    }
  }
  return selected;
}

/**
 * 只记“用哪个图标”，不存图形内容：`custom` 指向用户图标库里的条目。
 * 图标从库里移除后条目仍在，已经用着它的 Agent 照常显示。
 */
export const CustomAgentIconSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('builtin'), id: IdSchema }),
  z.strictObject({ kind: z.literal('custom'), iconId: IdSchema }),
  z.strictObject({
    kind: z.literal('text'),
    text: z.string().trim().min(1, { error: '图标文字不能为空' }).refine(
      value => countGraphemes(value) <= CUSTOM_AGENT_ICON_TEXT_MAX_GRAPHEMES,
      { error: `图标文字最多 ${CUSTOM_AGENT_ICON_TEXT_MAX_GRAPHEMES} 个字` },
    ),
  }),
]);
export type CustomAgentIcon = z.infer<typeof CustomAgentIconSchema>;

export const CustomAgentColorSchema = z.enum(['gray', 'teal', 'blue', 'violet', 'rose', 'orange', 'amber', 'olive']);
export type CustomAgentColor = z.infer<typeof CustomAgentColorSchema>;

const SkillNameSchema = z.string().min(1);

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
  description: z.string()
    .min(1)
    .max(CUSTOM_AGENT_DESCRIPTION_MAX_LENGTH, { error: `说明最多 ${CUSTOM_AGENT_DESCRIPTION_MAX_LENGTH} 个字符` }),
  systemPrompt: z.string()
    .min(1)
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

const EpochMsSchema = z.number().int().nonnegative();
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

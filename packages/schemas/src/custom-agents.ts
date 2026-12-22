import * as z from 'zod';

export const CUSTOM_AGENT_NAME_MAX_LENGTH = 40;
export const CUSTOM_AGENT_DESCRIPTION_MAX_LENGTH = 200;
export const CUSTOM_AGENT_SYSTEM_PROMPT_MAX_LENGTH = 40_000;
export const CUSTOM_AGENT_MAX_SHAPES = 12;
export const CUSTOM_AGENT_MAX_SELECTED_SKILLS = 50;
export const CUSTOM_AGENT_MAX_PROJECTS = 50;

const IdSchema = z.string().trim().min(1);
const FiniteNumberSchema = z.number().finite();
const FilledSchema = z.literal(true).optional();

const CustomAgentNameSchema = z
  .string()
  .trim()
  .min(1, { error: 'Agent 名称不能为空' })
  .max(CUSTOM_AGENT_NAME_MAX_LENGTH, { error: `Agent 名称最多 ${CUSTOM_AGENT_NAME_MAX_LENGTH} 个字符` })
  .refine(value => !/\p{Cc}/u.test(value), { error: 'Agent 名称不能包含换行或控制字符' });

const PathShapeSchema = z.strictObject({
  type: z.literal('path'),
  d: z.string().min(1),
  filled: FilledSchema,
});
const CircleShapeSchema = z.strictObject({
  type: z.literal('circle'),
  cx: FiniteNumberSchema,
  cy: FiniteNumberSchema,
  r: FiniteNumberSchema,
  filled: FilledSchema,
});
const EllipseShapeSchema = z.strictObject({
  type: z.literal('ellipse'),
  cx: FiniteNumberSchema,
  cy: FiniteNumberSchema,
  rx: FiniteNumberSchema,
  ry: FiniteNumberSchema,
  filled: FilledSchema,
});
const RectShapeSchema = z.strictObject({
  type: z.literal('rect'),
  x: FiniteNumberSchema,
  y: FiniteNumberSchema,
  width: FiniteNumberSchema,
  height: FiniteNumberSchema,
  filled: FilledSchema,
});
const LineShapeSchema = z.strictObject({
  type: z.literal('line'),
  x1: FiniteNumberSchema,
  y1: FiniteNumberSchema,
  x2: FiniteNumberSchema,
  y2: FiniteNumberSchema,
  filled: FilledSchema,
});
const PolylineShapeSchema = z.strictObject({
  type: z.literal('polyline'),
  points: z.string().min(1),
  filled: FilledSchema,
});
const PolygonShapeSchema = z.strictObject({
  type: z.literal('polygon'),
  points: z.string().min(1),
  filled: FilledSchema,
});

export const CustomAgentShapeSchema = z.discriminatedUnion('type', [
  PathShapeSchema,
  CircleShapeSchema,
  EllipseShapeSchema,
  RectShapeSchema,
  LineShapeSchema,
  PolylineShapeSchema,
  PolygonShapeSchema,
]);
export type CustomAgentShape = z.infer<typeof CustomAgentShapeSchema>;

export const CustomAgentIconSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('library'), id: IdSchema }),
  z.strictObject({
    kind: z.literal('custom'),
    shapes: z.array(CustomAgentShapeSchema)
      .min(1, { error: '自定义图标至少需要 1 个图形' })
      .max(CUSTOM_AGENT_MAX_SHAPES, { error: `自定义图标最多 ${CUSTOM_AGENT_MAX_SHAPES} 个图形` }),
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

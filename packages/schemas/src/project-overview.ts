import { SEMANTIC_OPTION_CATEGORIES, SEMANTIC_VALUE_TYPES } from './semantic-field-values/definitions/semanticFieldValue';
import { z } from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema, TrimmedStringSchema } from './scalar-schemas';
import { ReadModelRootAgentSchema } from './conversation/selected-agent';

/** 项目概览：跨文件夹列出项目里的全部文档，带系统自动记录的列。 */
export const PROJECT_OVERVIEW_CHANNEL = 'project-overview:list' as const;

/** 增量刷新一次最多补读的文档数；超过时调用方应整表重读。 */
export const PROJECT_OVERVIEW_MAX_DOCUMENT_IDS = 200;

export const ProjectOverviewRequestSchema = z.object({
  project_id: TrimmedStringSchema,
  /** 只读这些文档；省略时读整个项目。 */
  document_ids: z.array(TrimmedStringSchema).min(1).max(PROJECT_OVERVIEW_MAX_DOCUMENT_IDS).optional(),
}).strict();

/**
 * 改动是谁做的，与行动账本的执行者种类一致。`run` 是 Agent 主运行，具体是哪个 Agent 见同级的 `agent_id`；
 * `subrun` 是 Agent 派出的子任务（子 Agent 没有面向用户的名字，界面按同级的 `root_agent` 显示为“XX 的子任务”，不知道发起者时为“子任务”）；
 * `external` 是经外部控制入口（Linnya CLI）写入的改动，分不出调用方是人、脚本还是外部 Agent；
 * 调用方自报了名称时同级的 `external_executor` 给出它，只用于显示，Linnya 核实不了；
 * `plugin` 是插件的后台自动化。只有账本能说明的才给，说不清时为 null。
 */
export const ProjectOverviewActorSchema = z.enum(['run', 'subrun', 'user', 'external', 'plugin', 'automation']);

/** 执行的 Agent（注册表 ID），按 `toReadModelAgentId` 的约定：默认 Agent 为 null；`actor` 不是运行时也为 null。 */
const ProjectOverviewAgentIdSchema = NonEmptyStringSchema.nullable();

/** 外部调用方自报的名称；只对 `external` 给出，没报时为 null。 */
const ProjectOverviewExternalExecutorSchema = NonEmptyStringSchema.nullable();

export const ProjectOverviewDocumentSchema = z.object({
  document_id: NonEmptyStringSchema,
  node_type: NonEmptyStringSchema,
  /** 与 VFS 展示名一致：去掉文档类型后缀。 */
  title: NonEmptyStringSchema,
  parent_id: NonEmptyStringSchema.nullable(),
  /** 从项目根到所在文件夹的文件夹名；在根目录时为空数组。 */
  location: z.array(NonEmptyStringSchema),
  created_at: NonNegativeIntegerSchema,
  /** 是谁新建的；账本没有记下新建时为 null。 */
  creator: z.object({
    actor: ProjectOverviewActorSchema,
    plugin_id: NonEmptyStringSchema.nullable(),
    agent_id: ProjectOverviewAgentIdSchema,
    /** 子任务由哪个 Agent 发起，按 `toReadModelRootAgent` 的约定：只对 `subrun` 给出，不知道时为 null。 */
    root_agent: ReadModelRootAgentSchema.nullable(),
    external_executor: ProjectOverviewExternalExecutorSchema,
    /** 新建它的对话；不是在对话里新建的、或对话已不属于本项目时为 null。 */
    conversation_id: NonEmptyStringSchema.nullable(),
    conversation_title: z.string().nullable(),
  }).strict().nullable(),
  /** 最近一次改动的时间：账本与节点时间中较晚的一个（改名、移动也算）。 */
  last_modified_at: NonNegativeIntegerSchema,
  /** 最近一次改动是谁做的；账本解释不了这次改动（例如插件文档里用户自己的编辑尚未入账）时为 null。 */
  last_modified_by: z.object({
    actor: ProjectOverviewActorSchema,
    plugin_id: NonEmptyStringSchema.nullable(),
    agent_id: ProjectOverviewAgentIdSchema,
    root_agent: ReadModelRootAgentSchema.nullable(),
    external_executor: ProjectOverviewExternalExecutorSchema,
  }).strict().nullable(),
  /** 只对有待审阅修订的文档类型（内建 Markdown）给出；其他类型为 null。 */
  pending_revision_count: NonNegativeIntegerSchema.nullable(),
  /** 当前标签，按打标签的先后；没有标签时为空数组。 */
  tags: z.array(z.object({ id: NonEmptyStringSchema, name: NonEmptyStringSchema }).strict()),
  /** 标签带来的字段：版本（从未写过为 0）、当前可用字段（ID，按打标签先后）与已填的值（键是字段 ID；单选、多选存选项 ID）。 */
  properties: z.object({
    revision: NonNegativeIntegerSchema,
    field_ids: z.array(NonEmptyStringSchema),
    values: z.record(z.string(), z.unknown()),
  }).strict(),
}).strict();

/** 字段定义：界面按它显示字段条件、给看板分列。 */
export const ProjectOverviewFieldSchema = z.object({
  id: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
  value_type: z.enum(SEMANTIC_VALUE_TYPES),
  options: z.array(z.object({
    id: NonEmptyStringSchema,
    name: NonEmptyStringSchema,
    /** 选项类别；没有类别的旧选项为 null，看板列头据此回退到按名称推断。 */
    category: z.enum(SEMANTIC_OPTION_CATEGORIES).nullable(),
  }).strict()),
  /** 插件声明的字段，用户不能改。 */
  readonly: z.boolean(),
}).strict();

export const ProjectOverviewSchema = z.object({
  project_id: NonEmptyStringSchema,
  /** 请求了 `document_ids` 时只含其中仍在项目里的文档。 */
  documents: z.array(ProjectOverviewDocumentSchema),
  /** 整表读取时给出；按文档补读时为 null。 */
  folder_count: NonNegativeIntegerSchema.nullable(),
  /** 至少挂在一个标签上的字段定义（工作区级）。 */
  fields: z.array(ProjectOverviewFieldSchema),
}).strict();

export type ProjectOverviewRequest = z.infer<typeof ProjectOverviewRequestSchema>;
export type ProjectOverviewActor = z.infer<typeof ProjectOverviewActorSchema>;
export type ProjectOverviewDocument = z.infer<typeof ProjectOverviewDocumentSchema>;
export type ProjectOverview = z.infer<typeof ProjectOverviewSchema>;
export type ProjectOverviewField = z.infer<typeof ProjectOverviewFieldSchema>;

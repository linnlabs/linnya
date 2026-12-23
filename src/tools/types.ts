import type { MentionedAgent, ModelPurposeSnapshot, UserQuoteData } from '@app/schemas';
/**
 * @file src/tools/types.ts
 *
 * @brief 定义 Agent 工具的统一接口和类型系统
 *
 * @description
 * 此文件定义了所有 Agent 工具必须遵循的标准合同，包括工具的元数据描述、
 * 参数验证和执行接口。这个设计受到了 OpenAI Function Calling 和
 * FastMCP 的启发，确保工具的一致性和可扩展性。
 */

import type { ToolExecutionContext } from '@linnlabs/linnkit/runtime-kernel';
export type { ToolContextConversationView } from '@linnlabs/linnkit/runtime-kernel';
export type { ToolExecutionContext } from '@linnlabs/linnkit/runtime-kernel';
export { BaseTool, CommonParameterTypes } from '@linnlabs/linnkit/runtime-kernel';
export type {
  StructuredToolResult,
  ToolControlInfo,
  ToolObservationPreviewMeta,
  ToolResultImageMedia,
} from '@linnlabs/linnkit/runtime-kernel';
export type {
  ToolParameterProperty,
  ToolParameterSchema,
  ToolParameterType,
  ToolArgs,
  JsonSchemaValue,
  ToolResult,
  UnifiedToolResult,
  ToolRegistryEntry,
  AgentTool,
  FunctionToolSchema,
  ToolCallResult,
  ToolCallStreamingPolicy,
} from '@linnlabs/linnkit/runtime-kernel';
export type {
  ToolExecutionResult,
  ToolRuntimeDefinition,
  ToolRuntimePort,
  ToolSchemaBuildRequest,
} from '@linnlabs/linnkit/runtime-kernel';

/**
 * 工具执行上下文
 * 包含工具执行时需要的所有依赖和配置
 */
export type ToolResultImageDelivery = 'attach' | 'metadata_only';

export interface ToolResultImagePolicyPort {
  deliveryFor(context: ToolContext): ToolResultImageDelivery;
}

/** 未注入策略的上下文（单元测试夹具等）按可附加处理；生产运行由 Host 统一注入。 */
export function resolveToolResultImageDelivery(context: ToolContext): ToolResultImageDelivery {
  return context.toolResultImagePolicy?.deliveryFor(context) ?? 'attach';
}

export interface ToolContext extends ToolExecutionContext {
  /** Host 绑定会话的只读访问历史；Web 不持有全局域名计数或数据库。 */
  webReadAccessHistory?: import('./web/webread/definitions/webReadAccessHistory').WebReadAccessHistoryPort;
  /** Web owner 的文件物化窄端口；Host 绑定当前会话目录与删除准入。 */
  webFileStore?: import('./web/webread/file-acquisition/definitions/webFileAcquisition').WebFileStore;
  /** 当前运行实际 Agent 的冻结身份；只由 Host 注入，不从模型参数或 metadata 恢复。 */
  callerAgentId?: string;
  allowedSubagentTypes?: readonly string[];
  /** 当前 Agent 首次接纳时冻结的用户 Agent 帮忙候选；子运行不继承父级。 */
  callableAgents?: readonly import('../app-hosts/linnya/context/agent/contracts').CallableAgent[];
  /** 用户在这条消息里点名的 Agent；和下面两项一起只用于把原话交给被点名的 Agent，子运行不继承。 */
  mentionedAgents?: readonly MentionedAgent[];
  userQuote?: UserQuoteData;
  rawUserContent?: string;
  /** 当前 Agent 的 Skill 名单；未设置表示不限。 */
  allowedSkills?: readonly string[];
  /** Host 为当前 registered child 冻结的执行名单；空数组禁止全部，undefined 不增加限制。 */
  registeredChildAllowedTools?: readonly string[];
  /** 根 Agent 的冻结工具范围；与 child 独立，普通无 Agent 的 API 调用不注入。 */
  registeredRootAllowedTools?: readonly string[];
  /** 仅授权已接纳 Host 入口的原始单次调用，不能授予后继模型同名工具权限。 */
  authorizedHostToolCall?: {
    readonly toolName: string;
    readonly toolCallId: import('@linnlabs/linnkit/contracts').ToolCallId;
    /** 批次后直接交还 Host 时，结果由 Host 调用方（CLI、外部 Agent）接收，不再交给本 run 的模型。 */
    readonly resultReceiver?: 'host_caller';
  };
  /**
   * Host 判断本次工具结果能否附带图片：结果交给谁、对方能否看图只有 Host 知道。
   * 返回 metadata_only 时工具只给尺寸等事实，不登记资源、不签发 claim。
   */
  toolResultImagePolicy?: ToolResultImagePolicyPort;
  /** 当前 activation 的结果提交窄端口；不能从最新 run 状态反查并补猜身份。 */
  toolResultReceipts?: import('../app-hosts/linnya/application/run-resumption').ToolResultReceiptPort;
  /** 用户这次请求的根运行；根上下文按 RunContext 设定，child run 从父上下文继承，模型和插件不能提供。 */
  rootRunId?: string;
  /** 会话工作目录 admission；生成图片必须直接写入受管 conversation-scoped 目录。 */
  conversationWorkDirectoryAdmission?: import('../app-hosts/linnya/application/conversation-lifecycle').ConversationWorkDirectoryAdmissionPort;
  /** Host 注入的受管图片入口；工具结果图片通过它登记为 durable asset。 */
  managedImageIngress?: import('../domains/assets/features/managed-image-ingress').ManagedImageContentIngressPort;
  /** Host 注入的工具结果 claim registry；声明图片如何回流模型输入。 */
  toolResultAssetClaims?: import('../domains/assets/features/tool-result-claims').ToolResultAssetClaimRegistryPort;
  /** Host 注入的普通物理文件读取端口；read_file 不直接访问 Node 文件系统。 */
  physicalFileReader?: import('../app-hosts/linnya/application/file-read').PhysicalFileReaderPort;

  /** 根 run 启动时冻结；child run 继承，工具执行期间禁止重新读取全局设置。 */
  commandRunPermission?: import('../domains/commands/features/permission-settings').CommandRunPermissionContext;

  /** 由 Linnya host 注入的 Shell/process 用例；工具不能取得底层 owner 或 runner。 */
  shellToolRuntime?: import('../app-hosts/linnya/adapters/commands/shell-runtime/definitions').ShellToolRuntimePort;

  /** 由 Linnya host 注入的插件命令入口；plugin_cli 工具只能经它调用已启用插件的命令。 */
  pluginCliToolRuntime?: import('../app-hosts/linnya/application/plugin-cli-tool').PluginCliToolRuntimePort;

  /** 由 Linnya host 注入的安全无模型 Core CLI 入口；仅供外部 core_cli 工具使用。 */
  coreCliToolRuntime?: import('../app-hosts/linnya/application/core-cli-tool').CoreCliToolRuntimePort;

  /**
   * 🔥 Deep Research 上下文（Phase 3 / Milestone 4）
   *
   * 设计目标：
   * - 承载 Deep Research 的实例隔离键（instanceId）；
   * - 替代旧的 workflowKey/workflowInstanceId；
   * - 必须由编排层在 run 启动时注入，工具层只读。
   */
  research?: {
    instanceId: string;
  };

  /** 搜索服务实例 */
  searchService?: unknown;
  /** 嵌入模型ID */
  embeddingModelId?: string;
  /** 重排序模型ID */
  rerankModelId?: string;
  /** 图片生成模型ID */
  imageGenerationModelId?: string;
  modelPurposeSnapshot?: ModelPurposeSnapshot;
  /** 当前 Workspace 项目 ID（由前端 / 编排器注入，AI 无需手动传参） */
  workspaceProjectId?: string;
  /** 当前 Workspace 项目的人类可读元信息 */
  workspaceProjectMetadata?: {
    id?: string;
    name?: string;
    description?: string | null;
  };
  /** 工具只接收当前工作区连接，连接的初始化与关闭由宿主管理。 */
  databaseService?: Pick<import('../electron-main/services/database').DatabaseService, 'getDb'>;
  /** 工作区节点树服务实例 */
  workspaceService?: import('../electron-main/services/workspace/workspace').WorkspaceService;
  /** Workspace mutation 发布端口：工具写入真实 workspace 事实后用于通知 renderer 刷新。 */
  workspaceMutationPublisher?: import('../features/workspace/definitions/workspaceMutationPublisher').WorkspaceMutationPublisher;
  /** Host 文件写入 provider 每次写入时读取，模型参数不能指定接受模式。 */
  readMarkdownRevisionSettings?: () => import('@app/schemas').MarkdownRevisionSettings;
}

/**
 * 工具幂等策略（Phase 3）
 *
 * 中文备注：
 * - 用于防止“同一会话内重试”导致的重复副作用；
 * - 只建议在“写入型工具”启用；read-only 工具默认不启用，避免误去重造成结果不新鲜。
 */
export type ToolIdempotencyScope = 'conversation' | 'turn';
export type ToolIdempotencyPolicy = { scope: ToolIdempotencyScope };

/**
 * Linnya concrete tools 构建请求级动态 Schema 时可读取的最小产品上下文。
 *
 * 该合同不进入 Linnkit，也不包含 query/history；新增字段必须有具体工具消费者，
 * 避免把完整 Agent 请求或任意 metadata 暴露给工具注册表中的所有工具。
 */
export type LinnyaToolSchemaContext = Readonly<
  Pick<
    ToolContext,
    'imageGenerationModelId' | 'callerAgentId' | 'allowedSubagentTypes' | 'callableAgents'
  >
>;

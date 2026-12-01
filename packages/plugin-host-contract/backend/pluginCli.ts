import type { BackendPluginUploadContext } from './pluginIpcRuntime';
import type { ConversationExternalSender, ModelPurposeSnapshot } from '@app/schemas';
import type { PluginInferenceOperation, PluginInferencePort } from './inferenceRuntime';

/** 只交付 Host 管理的副本，不能据此获得会话原件或任意磁盘路径。 */
export type BackendPluginCliStagedFile = Pick<BackendPluginUploadContext, 'file' | 'acceptFile'>;

export interface BackendPluginCliResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** 当前 App bridge v1 不开放外部文件、任意网络、GUI 或通用本地 IPC。 */
export interface BackendPluginCliAccessPlan {
  /** required 为内部数据读取；write 同时需要父 Shell 的写入权限。 */
  readonly internalDataAccess: 'none' | 'required' | 'write';
  readonly conversationFiles: 'none' | 'read' | 'write';
  readonly externalFiles: 'denied';
  readonly network: 'denied';
  readonly guiControl: 'denied';
  readonly localIpcControl: 'denied';
  /** 官方 CLI 显式声明 Host 代执行的固定模型操作；不授予任意网络能力。 */
  readonly hostInference?: readonly PluginInferenceOperation[];
}

/**
 * 插件命令改了一份用户文档：登记进 Host 的行动账本（细账），项目概览的“最近修改”和按运行查改动据此说出是谁改的。
 * 只给文档、部分、版本引用与计数，执行者和项目由 Host 按入口绑定，插件不能自报；账本不做撤回与审阅，它们仍归插件。
 */
export interface BackendPluginDocumentChange {
  readonly documentId: string;
  /** 文档类型（工作区节点的类型），读取方据此把改动交回对应 owner 的审阅或历史。 */
  readonly documentType: string;
  readonly action: 'create' | 'update';
  /** 插件定义的文档内部分身份，例如某一页；整份文档时省略。 */
  readonly part?: string;
  /** 插件自己的版本引用。 */
  readonly beforeRef?: string;
  readonly afterRef?: string;
  /** 少量计数，例如加了几张卡；不放正文片段。 */
  readonly summary?: Readonly<Record<string, number>>;
}

export interface BackendPluginCliExecutionContext {
  /** 只有父 Shell 权限门禁通过后才提供；插件必须在 execute 内按自身窄类型读取。 */
  readonly hostContext: unknown;
  /** 当前 bridge 从已授权父 execution 冻结的会话身份；旧 Host 可能未提供。 */
  readonly conversationId?: string;
  /** 已授权父 Shell 所属的实际 Agent run；不接受 argv 或 HTTP header 代填。 */
  readonly agentRunId?: string;
  /** Host 经 Conversation owner 解析的项目归属；不接受 CLI argv 覆盖。 */
  readonly projectId?: string;
  /**
   * 经外部入口（`linnya tools call plugin_cli`）直接调用时，运行登记时冻结的发件人：入口和调用方自报的名称。
   * 插件据此在自己的改动记录里标出“是谁经命令行改的”。名称 Host 核实不了，只能用于显示，
   * 不得参与任何权限、审批或准入判断。Linnya Agent 在 Shell 里调用时没有这一项，执行者是它自己的运行。
   */
  readonly externalSender?: ConversationExternalSender;
  /**
   * 申报写内部数据（`internalDataAccess: 'write'`）的命令才有：在自己的提交事务里登记改了哪份用户文档。
   * 同步写入 `hostContext` 给的同一个数据库连接，随插件事务提交或回滚，所以要在事务内、确有改动时调用。
   * 独立命令模式等没有行动账本的宿主不提供，此时改动不入账。
   */
  readonly recordDocumentChange?: (change: BackendPluginDocumentChange) => void;
  /** 父 Agent 接纳时冻结的用途 ID；目录、密钥和端点仍在 Host。 */
  readonly modelPurposeSnapshot?: ModelPurposeSnapshot;
  /** 仅声明并获准的操作可执行，随本次 invocation 取消和收口。 */
  readonly inference?: PluginInferencePort;
  /** 权限接纳后在当前会话内读取；副本复用上传上限和任务接纳后的文件所有权。 */
  readonly stageConversationFile?: (locator: string) => Promise<BackendPluginCliStagedFile>;
  readonly signal: AbortSignal;
}

export interface BackendPluginCliPlan {
  readonly access: BackendPluginCliAccessPlan;
  execute(context: BackendPluginCliExecutionContext): Promise<BackendPluginCliResult>;
}

export type BackendPluginCliPreparation =
  | { readonly status: 'ready'; readonly plan: BackendPluginCliPlan }
  | { readonly status: 'completed'; readonly result: BackendPluginCliResult };

/**
 * 插件贡献的是 CLI 领域能力，不是 Agent 工具或 transport。argv、parser、exit code 与
 * stdout/stderr 语义归插件；当前 App bridge 和 standalone command mode 只是两个宿主 adapter。
 */
export interface BackendPluginCliContribution {
  prepare(input: {
    readonly argv: readonly string[];
    readonly invocationId: string;
    readonly conversationRoot: string;
  }): BackendPluginCliPreparation;
}

import type { BackendPluginUploadContext } from './pluginIpcRuntime';
import type { ConversationExternalSender, DataEntryRequest, DataEntryResult, ModelPurposeSnapshot } from '@app/schemas';
import type { PluginInferenceOperation, PluginInferencePort } from './inferenceRuntime';
import type { BackendPluginDocumentChangeRecorder } from './documentChange';

/** 只交付 Host 管理的副本，不能据此获得会话原件或任意磁盘路径。 */
export type BackendPluginCliStagedFile = Pick<BackendPluginUploadContext, 'file' | 'acceptFile'>;

export interface BackendPluginCliResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** 当前 App bridge v1 不向插件开放外部文件、任意网络、GUI 或通用本地 IPC。 */
export interface BackendPluginCliAccessPlan {
  /** required 为内部数据读取；write 同时需要父 Shell 的写入权限。 */
  readonly internalDataAccess: 'none' | 'required' | 'write';
  readonly conversationFiles: 'none' | 'read' | 'write';
  /** 仅内建决策卡可申报外部普通文件读取，插件申报仍拒绝。 */
  readonly externalFiles: 'denied' | 'read';
  readonly network: 'denied';
  readonly guiControl: 'denied';
  readonly localIpcControl: 'denied';
  /**
   * 在对话里向人提交、撤回或转交一张决策卡。它只是把一件事摆到人面前，不改文档、文件或别的数据，
   * 所以只读档也允许；附带的材料仍按上面两项申报读取。只有 Host 内建命令可以申报，插件申报会被拒绝。
   */
  readonly conversationDecisions?: 'write';
  /** 官方 CLI 显式声明 Host 代执行的固定模型操作；不授予任意网络能力。 */
  readonly hostInference?: readonly PluginInferenceOperation[];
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
   * 从 Linnya 外的终端直接运行时，运行登记时冻结的发件人：入口和调用方自报的名称。
   * 插件据此在自己的改动记录里标出“是谁经命令行改的”。名称 Host 核实不了，只能用于显示，
   * 不得参与任何权限、审批或准入判断。Linnya Agent 在 Shell 里调用时没有这一项，执行者是它自己的运行。
   */
  readonly externalSender?: ConversationExternalSender;
  /**
   * 申报写内部数据（`internalDataAccess: 'write'`）的命令才有：在自己的提交事务里登记改了哪份用户文档。
   * 同步写入 `hostContext` 给的同一个数据库连接，随插件事务提交或回滚，所以要在事务内、确有改动时调用。
   * 独立命令模式等没有行动账本的宿主不提供，此时改动不入账。
   */
  readonly recordDocumentChange?: BackendPluginDocumentChangeRecorder;
  /** 父 Agent 接纳时冻结的用途 ID；目录、密钥和端点仍在 Host。 */
  readonly modelPurposeSnapshot?: ModelPurposeSnapshot;
  /** 仅声明并获准的操作可执行，随本次 invocation 取消和收口。 */
  readonly inference?: PluginInferencePort;
  /**
   * 权限接纳后读取当前会话工作目录里的一份文件：相对路径（`batch.json`、`inputs/batch.json`）或
   * `conversation:/` 开头的写法都可以，绝对路径不接受。副本复用上传上限和任务接纳后的文件所有权。
   */
  readonly stageConversationFile?: (filePath: string) => Promise<BackendPluginCliStagedFile>;
  /** 仅在本次业务回执已持久化、所有业务动作结束后交付最终成功输出。旧宿主或 Shell 可以省略。
   * 返回值须与 execute 最终交给宿主的结果完全相同。该回执不授予执行或重试权限。 */
  readonly deliverCommittedResult?: (result: BackendPluginCliResult) => void;
  readonly signal: AbortSignal;
}

/** 命令要读的一份文本输入，按它在 argv 里的写法声明。 */
export interface BackendPluginCliInputFile {
  /** 选项名，例如 `--ops-file`。 */
  readonly option: string;
  /** 这个选项的值，与 argv 里写的一致。 */
  readonly path: string;
}

export interface BackendPluginCliPlan {
  /** 插件确认是已配置规则的批次提交时声明。仍保留本次调用的会话及权限。 */
  readonly operation?: 'data_entry';
  readonly access: BackendPluginCliAccessPlan;
  /**
   * 执行时要从会话工作目录读的文本文件。从 Linnya 外的终端运行时，文件在调用方的当前目录里，
   * Host 据此请终端读出内容、放进会话目录，再把 argv 里的路径换成放好的位置重新 prepare。
   * 对话里的 Shell 本来就在会话目录，不看这一项。漏报的选项从外面运行时会读不到文件。
   */
  readonly inputFiles?: readonly BackendPluginCliInputFile[];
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
  /** 独立数据入口。与命令行共用插件生命周期，不能执行 argv，也不需要会话或 Agent。 */
  receiveBatch?(request: DataEntryRequest, context: {
    readonly projectId: string;
    readonly scheduled?: { readonly taskId: string; readonly runId: string };
    readonly hostContext: unknown;
    readonly signal: AbortSignal;
  }): DataEntryResult;
  prepare(input: {
    readonly argv: readonly string[];
    readonly invocationId: string;
    readonly conversationRoot: string;
  }): BackendPluginCliPreparation;
}

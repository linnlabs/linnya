import type { ConversationExternalSender, ModelPurposeSnapshot } from '@app/schemas';
import type { BackendPluginCliContribution, BackendPluginCliExecutionContext, BackendPluginCliInputFile, BackendPluginCliPreparation } from '@linnya/plugin-host-contract/backend';
import type { ActionActor, ActionLedgerEntryInput } from 'src/domains/action-ledger';
import type { PluginInferenceOperation, PluginInferencePort } from '@linnya/plugin-host-contract/backend/inferenceRuntime';

import type { BackendPluginCliRegistration } from '../../../plugin-registry/registry';
import type { PluginCliBridgeFailureCode } from './pluginCliBridgeProtocol';
import type {
  PluginCliBridgeUnexpectedFailureStage,
  PluginCliConversationInputSession,
} from './pluginCliShellBridgeRuntime';

/**
 * 一次命令由谁发起、以什么权限运行。Shell 桥从父 Shell 的冻结 launch 取得，
 * 外部终端的 linnya_command 工具从当前 run 的权限快照取得；两条入口之后走同一份准入与执行规则。
 */
export interface PluginCliInvocationScope {
  readonly conversationId: string;
  readonly agentRunId: string;
  readonly originToolCallId?: string;
  /** 已经过会话工作目录准入的 canonical 路径；插件只能在其中写受管产物。 */
  readonly conversationRoot: string;
  /** 调用身份前缀，用于拼出可追溯的 invocationId。 */
  readonly invocationIdPrefix: string;
  readonly permission: {
    readonly internalDataAccess: 'allowed' | 'denied';
    readonly effectiveLevel: 'read_only' | 'standard' | 'full_access';
  };
  /** 错误文案里的权限主体，例如 “this Shell execution”。 */
  readonly permissionSubject: string;
  readonly deliverCommittedResult?: BackendPluginCliExecutionContext['deliverCommittedResult'];
  /**
   * 是否允许插件申报模型操作。外部命令行发起的运行承诺不调用 Linnya 的模型，
   * 所以该入口传 unavailable，申报了 hostInference 的命令在执行前被拒绝。
   */
  readonly hostInference:
    | { readonly status: 'available'; readonly modelPurposeSnapshot?: ModelPurposeSnapshot }
    | { readonly status: 'unavailable'; readonly reason: string };
  /** 任一信号取消都会中止本次调用：父执行结束、客户端断开、工具调用被停止等。 */
  readonly signals: readonly AbortSignal[];
  /**
   * 只有外部入口（linnya_command 工具）传：运行登记时冻结的发件人，原样交给插件标出执行者。
   * Shell 桥不传——Shell 里调用插件命令的是 Linnya 自己的 Agent，即使那次运行是外部 `send` 发起的。
   * 显示用，权限判断不读它。
   */
  readonly externalSender?: ConversationExternalSender;
  /**
   * 命令改用户文档时记到谁名下（行动账本的执行者），只用于登记，不参与准入。
   * linnya_command 工具按工具上下文给出：外部命令行接纳的那次 Host 工具调用记为 external，带运行身份。
   * Shell 桥不给，执行规则按 Host 冻结的运行编号查运行记录，与 Shell 里的内建命令相同。
   */
  readonly actionActor?: ActionActor;
}

export type PluginCliInvocationTarget =
  | { readonly kind: 'core' }
  | { readonly kind: 'plugin'; readonly pluginId: string };

/** 插件命令改用户文档时的行动账本登记口；数据库连接由 Host 装配时绑定。 */
export interface PluginCliActionLedgerPort {
  /** 只拿到运行编号的入口（Shell 桥）按运行记录得出执行者，见 `readStoredCommandActor`。 */
  actorForRun(agentRunId: string, conversationId: string, toolCallId?: string): ActionActor;
  /** 细账：与插件写入同一个数据库连接、同步写入，在插件事务里调用时随它提交或回滚。 */
  record(actor: ActionActor, entry: ActionLedgerEntryInput): void;
}

/** 内建命令可先从已准入的对话目录读取参数文件，再根据实际引用申报权限。插件仍使用同步 prepare。 */
export interface CoreCliFilePreparation {
  readonly status: 'requires_file';
  readonly inputFiles: readonly BackendPluginCliInputFile[];
  /** 终端预检只列出输入文件，实际执行时在会话目录准入内读取一次，再核对材料权限。 */
  prepare(): Promise<BackendPluginCliPreparation>;
}

export interface CoreCliContribution {
  prepare(input: Parameters<BackendPluginCliContribution['prepare']>[0]): BackendPluginCliPreparation | CoreCliFilePreparation;
}

export interface PluginCliInvocationDependencies {
  readonly coreCli?: CoreCliContribution;
  readonly resolveCli: (pluginId: string) => BackendPluginCliRegistration | undefined;
  readonly internalDataContext: unknown;
  readonly createInferenceSession?: (input: {
    readonly operations: readonly PluginInferenceOperation[];
    readonly signal: AbortSignal;
  }) => { readonly inference: PluginInferencePort; close(): Promise<void> };
  readonly createConversationInput?: (input: {
    readonly conversationId: string;
    readonly signal: AbortSignal;
    /** 仅当外层调用已按同一会话持有 `conversationAdmission.withAdmission` 时传入，避免可重入死锁。 */
    readonly admittedRoot?: string;
  }) => PluginCliConversationInputSession;
  readonly readConversationProjectId?: (conversationId: string) => Promise<string | null | undefined>;
  /** 没有行动账本的装配（只在测试里）不给，插件的改动不入账。 */
  readonly actionLedger?: PluginCliActionLedgerPort;
  readonly createInvocationId: () => string;
}

/** 已知业务结果：权限拒绝、插件不可用、取消、输出超限。调用方原样投影，不记为未知异常。 */
export class PluginCliBridgeFailure extends Error {
  constructor(
    readonly code: PluginCliBridgeFailureCode,
    readonly exitCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'PluginCliBridgeFailure';
  }
}

/** 未知异常带上失败阶段交给入口自己的诊断端口；正文与栈不能进入命令输出。 */
export class PluginCliInvocationUnexpectedError extends Error {
  constructor(
    readonly stage: PluginCliBridgeUnexpectedFailureStage,
    readonly invocationId: string | undefined,
    readonly pluginId: string | undefined,
    readonly causeError: unknown,
  ) {
    super('Plugin CLI invocation failed unexpectedly.');
    this.name = 'PluginCliInvocationUnexpectedError';
  }
}

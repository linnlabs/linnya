import type { ConversationExternalSender } from '@app/schemas';
import type { CommandRunPermissionSnapshotV1 } from '@app/schemas/commands';
import type {
  BackendPluginCliExecutionContext,
  BackendPluginCliInputFile,
  BackendPluginCliResult,
} from '@linnya/plugin-host-contract/backend';
import type { ActionActor } from 'src/domains/action-ledger';

/** 终端送来的文件写在会话目录的这个子目录里，命令按 `inputs/<名称>` 读取。 */
export const LINNYA_COMMAND_INPUT_DIRECTORY = 'inputs';

/** 终端送来的一份输入文件。 */
export interface LinnyaCommandInputFile {
  /** 只是文件名，不含目录；同名整份替换，重试同一命令时内容不变。 */
  readonly name: string;
  readonly text: string;
}

/** 一行命令能不能从 Linnya 外的终端运行。只解析参数，不执行，也不需要对话。 */
export type LinnyaCommandCheck =
  /** 已经有结果：帮助、写错的参数、不能从外面运行的命令。 */
  | { readonly status: 'finished'; readonly result: BackendPluginCliResult }
  /** 可以运行；`inputFiles` 是命令要读的文件，按 argv 里的写法列出。 */
  | { readonly status: 'runnable'; readonly inputFiles: readonly BackendPluginCliInputFile[] };

export interface LinnyaCommandInvocationRequest {
  readonly conversationId: string;
  readonly agentRunId: string;
  readonly toolCallId: string;
  /** `linnya` 后面的词。 */
  readonly argv: readonly string[];
  /** 命令开始前写进会话目录；写文件需要非只读档位。 */
  readonly inputFiles: readonly LinnyaCommandInputFile[];
  /** 当前根 run 启动时冻结的权限；这个入口没有审批，生效档位就是它。 */
  readonly permission: CommandRunPermissionSnapshotV1;
  /**
   * 改用户文档时记到谁名下，由工具按 ToolContext 得出（规则同文件工具）：外部命令行接纳的那次调用记为 external，
   * 带运行身份。没有运行编号的工具上下文（只在测试装配里）没有，改动不入账。
   */
  readonly actionActor?: ActionActor;
  readonly deliverCommittedResult?: BackendPluginCliExecutionContext['deliverCommittedResult'];
  readonly signal?: AbortSignal;
}

/** 工具和对话控制只拿到这个窄端口，不接触插件注册表、数据库或会话目录准入。 */
export interface LinnyaCommandRuntimePort {
  check(argv: readonly string[]): LinnyaCommandCheck;
  /** 拒绝、取消和未知异常也是一次命令结果：退出码，加 stderr 里的一行说明。 */
  invoke(request: LinnyaCommandInvocationRequest): Promise<BackendPluginCliResult>;
}

/** 未知异常只在宿主日志里留身份与阶段，命令结果只给关联号。 */
export interface LinnyaCommandDiagnosticPort {
  recordUnexpectedFailure(input: {
    readonly correlationId: string;
    readonly stage: string;
    /** 运行前核对时还没有对话，这三个身份都没有。 */
    readonly conversationId?: string;
    readonly agentRunId?: string;
    readonly toolCallId?: string;
    /** `linnya` 后面的第一个词：内建命令名或插件 ID。 */
    readonly command: string;
    readonly invocationId?: string;
    readonly error: unknown;
  }): void;
}

/** 读外部入口发起这次运行时登记的发件人；不是外部发起的运行返回 null。 */
export type LinnyaCommandExternalSenderReader = (agentRunId: string) => ConversationExternalSender | null;

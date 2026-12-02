import type { ConversationExternalSender } from '@app/schemas';
import type { CommandRunPermissionSnapshotV1 } from '@app/schemas/commands';
import type { BackendPluginCliExecutionContext } from '@linnya/plugin-host-contract/backend';
import type { ActionActor } from 'src/domains/action-ledger';

import type { PluginCliBridgeFailureCode } from '../../plugin-cli-shell-bridge';

/** 插件命令的输入文件都写在会话目录的这个子目录里，命令参数按 `conversation:/inputs/<名称>` 引用。 */
export const PLUGIN_CLI_INPUT_DIRECTORY = 'inputs';

/**
 * 外部调用方随命令交来的一份文本输入（例如画布的操作批次）。外部 Agent 的 write_file 只写 Workspace 文档，
 * 单个命令参数又有长度上限，插件需要读的输入文件只能这样交进会话目录。
 */
export interface PluginCliToolInputFile {
  /** 只是文件名，不含目录；同名覆盖，重试同一命令时内容不变。 */
  readonly name: string;
  readonly text: string;
}

export interface PluginCliToolInvocationRequest {
  readonly conversationId: string;
  readonly agentRunId: string;
  readonly toolCallId: string;
  readonly pluginId: string;
  readonly argv: readonly string[];
  /** 在插件命令开始前写进会话目录；写文件需要非只读档位。 */
  readonly inputFiles: readonly PluginCliToolInputFile[];
  /** 当前根 run 启动时冻结的权限；工具入口没有审批，生效档位就是它。 */
  readonly permission: CommandRunPermissionSnapshotV1;
  /**
   * 插件改用户文档时记到谁名下，由工具按 ToolContext 得出（规则同文件工具）：外部命令行接纳的那次调用记为 external，
   * 带运行身份。没有运行编号的工具上下文（只在测试装配里）没有，改动不入账。
   */
  readonly actionActor?: ActionActor;
  readonly deliverCommittedResult?: BackendPluginCliExecutionContext['deliverCommittedResult'];
  readonly signal?: AbortSignal;
}

export type PluginCliToolInvocationResult =
  | {
      readonly status: 'completed';
      readonly exitCode: number;
      readonly stdout: string;
      readonly stderr: string;
    }
  | {
      readonly status: 'rejected';
      readonly code: PluginCliBridgeFailureCode;
      readonly exitCode: number;
      readonly message: string;
    };

/** plugin_cli 工具只拿到这个窄端口，不接触插件注册表、数据库或会话目录准入。 */
export interface PluginCliToolRuntimePort {
  invoke(request: PluginCliToolInvocationRequest): Promise<PluginCliToolInvocationResult>;
}

/** 未知异常只在宿主日志里留身份与阶段，命令结果只给关联号。 */
export interface PluginCliToolDiagnosticPort {
  recordUnexpectedFailure(input: {
    readonly correlationId: string;
    readonly stage: string;
    readonly conversationId: string;
    readonly agentRunId: string;
    readonly toolCallId: string;
    readonly pluginId: string;
    readonly invocationId?: string;
    readonly error: unknown;
  }): void;
}

/** 读外部入口发起这次运行时登记的发件人；不是外部发起的运行返回 null。 */
export type PluginCliToolExternalSenderReader = (agentRunId: string) => ConversationExternalSender | null;

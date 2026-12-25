import type { DataEntryResult } from '@app/schemas';
import type { ScheduledCommandPort } from '../../../../application/scheduled-tasks';
import type { ShellToolRuntimePort } from '../../shell-runtime';
import type { CommandRunnerPrewarmMetricsSnapshot } from '../../runner-runtime';
import type { CoreCliToolRuntimePort } from 'src/app-hosts/linnya/application/core-cli-tool';
import type { PluginCliToolRuntimePort } from 'src/app-hosts/linnya/application/plugin-cli-tool';
import type { CommandAgentRunLifecyclePort } from '../../process-owner';
import type {
  CommandExecutionOwnerPort,
  CommandProcessObservationPort,
  ConversationCommandApprovalDeletionPort,
} from 'src/domains/commands';

/** App 生命周期只取得运行事实和结束能力，不能取得 Shell、handle、PID 或 Agent run 内部能力。 */
export interface CommandAppOwnerLifecyclePort {
  hasExecutingCommands(): boolean;
  endOwnerAndWait(): Promise<void>;
}

/**
 * Commands 的 App Host 生产 scope。它不属于 Electron；桌面壳和 headless App Server
 * 都只能通过窄 port 注入自己的展示与 runner adapter。
 */
export interface CommandProductionScope extends CommandAppOwnerLifecyclePort {
  submitDataEntry(body: unknown, scope: { projectId: string; signal: AbortSignal }): DataEntryResult;
  readonly scheduledCommand: ScheduledCommandPort;
  readonly shellToolRuntime: ShellToolRuntimePort;
  /** 外部命令行 plugin_cli 工具的插件命令入口；与 Shell 桥共用执行规则。 */
  readonly pluginCliToolRuntime: PluginCliToolRuntimePort;
  /** 外部命令行 core_cli 工具的安全无模型入口；与 Shell 桥共用同一 Core CLI。 */
  readonly coreCliToolRuntime: CoreCliToolRuntimePort;
  readonly agentRunLifecycle: CommandAgentRunLifecyclePort;
  /** 只供 App 级对话删除工作流使用，不向 History 或 renderer 暴露进程 owner。 */
  readonly conversationCleanupCommands: Pick<
    CommandExecutionOwnerPort & CommandProcessObservationPort,
    'beginConversationStop' | 'stopConversationAndWait' | 'forgetDeletedConversation'
  >;
  /** 删除工作流只能清除已有批准，不能借此读取或创建批准。 */
  readonly conversationApprovalDeletion: ConversationCommandApprovalDeletionPort;
  /** 对话删除固定步骤显式清理 UI-only command settlement，不能只依赖外键。 */
  readonly conversationCardSettlementDeletion: {
    drainConversation(conversationId: string): Promise<void>;
    deleteForConversation(conversationId: string): Promise<void>;
  };
  /**
   * 轻量空白 runner 预热触发器（如模型开始流式输出 shell 工具调用时调用）。
   * 幂等且不抛错；未提前触发时，首条真实命令仍会按默认策略自动补位。
   */
  readonly warmUpRunner?: () => void;
  /** 读取一次性 runner 单槽预热池的只读命中/退役统计，用于诊断与验收。 */
  readonly readRunnerPrewarmMetrics?: () => CommandRunnerPrewarmMetricsSnapshot;
}

import type {
  CommandApprovalPendingProjectionV1,
  CommandExecutionPresentationFactsV1,
  CommandOutputIncompleteReason,
  CommandProcessHandle,
  CommandToolOutputDisplay,
  ProcessToolPublicRejectionCode,
  ShellToolPublicRejectionCode,
  ShellToolTerminalSummary,
} from '@app/schemas/commands';
import type { ToolTitleDescriptor } from '@linnya/plugin-host-contract/renderer/toolUi';

export type CommandExecutionDisplayState =
  | 'starting'
  | 'running'
  | 'completed'
  | 'rejected'
  | 'failed';

/**
 * 卡片给用户看的结局。进程结束（`completed`）不等于跑成了：被取消、超时、随会话运行结束
 * 是三种不同的结局，不能沿用“已运行”和成功色。
 */
export type CommandExecutionOutcome =
  | CommandExecutionDisplayState
  /** 进程自己结束，但退出码非零或被信号结束；不一定是出错（grep 没找到也返回 1），所以不算失败。 */
  | 'exited_nonzero'
  | 'cancelled'
  | 'timed_out'
  | 'stopped';

/**
 * 终端输出区的结构化可用状态，由 Host 的 display.hasOutput 与 command_output_store 投影而来。
 * 界面按此状态展示本地化空态/不可用说明，不再把写给 Agent 的英文占位文本直接当终端输出。
 */
export type CommandExecutionOutputState =
  | 'present'
  | 'empty'
  | 'unavailable';

interface CommandExecutionPresentationBase {
  readonly state: CommandExecutionDisplayState;
  readonly observation: string;
  readonly outputState?: CommandExecutionOutputState;
  readonly display?: CommandToolOutputDisplay;
  readonly terminal?: ShellToolTerminalSummary;
  readonly executionFacts?: CommandExecutionPresentationFactsV1;
  readonly incomplete: boolean;
  readonly incompleteReasons: readonly CommandOutputIncompleteReason[];
}

/**
 * 模型已声明一次命令调用，但参数尚未通过 command owner admission。
 * 该状态只承载生命周期事实，不能伪造 command、process handle 或 action。
 */
export interface CommandExecutionLifecyclePresentationData
  extends CommandExecutionPresentationBase {
  readonly kind: 'command_execution_lifecycle';
  readonly source: 'shell' | 'process';
  readonly state: 'starting' | 'failed';
  readonly toolCallId?: string;
}

export interface ShellCommandExecutionPresentationData extends CommandExecutionPresentationBase {
  readonly kind: 'command_execution';
  readonly source: 'shell';
  readonly toolCallId?: string;
  readonly command: string;
  readonly description?: string;
  readonly cwd?: string;
  readonly interactive: boolean;
  readonly processHandle?: CommandProcessHandle;
  readonly nextCursor?: number;
  readonly rejectionCode?: ShellToolPublicRejectionCode;
  readonly lastProcessAction?: string;
  readonly lastProcessRejectionCode?: ProcessToolPublicRejectionCode;
}

export interface ProcessCommandExecutionPresentationData extends CommandExecutionPresentationBase {
  readonly kind: 'command_execution';
  readonly source: 'process';
  readonly effect: 'pending' | 'observation' | 'control_accepted' | 'rejected' | 'failed';
  readonly processHandle: CommandProcessHandle;
  readonly action: string;
  readonly nextCursor?: number;
  readonly rejectionCode?: ProcessToolPublicRejectionCode;
  readonly auditStatus?: 'complete' | 'incomplete';
}

export type CommandExecutionPresentationData =
  | CommandExecutionLifecyclePresentationData
  | ShellCommandExecutionPresentationData
  | ProcessCommandExecutionPresentationData;

/** 命令卡片的动态展示；审批和终态只覆盖视觉，不改写工具 lifecycle。 */
export interface CommandExecutionDisplay {
  readonly data: CommandExecutionPresentationData;
  readonly approvalStatus?: CommandApprovalPendingProjectionV1['status'];
  readonly title: ToolTitleDescriptor;
}

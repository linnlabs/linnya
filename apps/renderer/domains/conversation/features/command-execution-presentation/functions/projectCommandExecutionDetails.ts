import type {
  CommandOutputIncompleteReason,
  ShellToolPublicRejectionCode,
} from '@app/schemas/commands';

import type { ConversationMessageKey } from '../../../definitions/conversationMessages';
import type { CommandExecutionPresentationData } from '../definitions/commandExecutionPresentation';

const INCOMPLETE_REASON_KEYS: Readonly<
  Record<CommandOutputIncompleteReason, ConversationMessageKey>
> = {
  retained_window_omitted:
    'conversation.tool.command.outputIncomplete.retainedWindowOmitted',
  text_projection_failed:
    'conversation.tool.command.outputIncomplete.textProjectionFailed',
};

const SHELL_REJECTION_MESSAGE_KEYS: Readonly<
  Record<ShellToolPublicRejectionCode, ConversationMessageKey>
> = {
  approval_denied: 'conversation.tool.command.rejection.approval_denied',
  permission_denied: 'conversation.tool.command.rejection.permission_denied',
  permission_unavailable: 'conversation.tool.command.rejection.permission_unavailable',
  invalid_arguments: 'conversation.tool.command.rejection.invalid_arguments',
  working_directory_unavailable: 'conversation.tool.command.rejection.working_directory_unavailable',
  capacity_unavailable: 'conversation.tool.command.rejection.capacity_unavailable',
  runtime_unavailable: 'conversation.tool.command.rejection.runtime_unavailable',
  audit_unavailable: 'conversation.tool.command.rejection.audit_unavailable',
  execution_failed: 'conversation.tool.command.rejection.execution_failed',
};

export type CommandExecutionOutputPresentation =
  | { readonly kind: 'output'; readonly text: string }
  | {
      readonly kind: 'empty';
      readonly messageKey: ConversationMessageKey;
      readonly params?: Readonly<Record<string, string | number>>;
    }
  | { readonly kind: 'none' };

/**
 * 依据命令卡片的结构化状态决定输出区呈现：
 * - 被拒绝、无输出、输出不可用与控制动作已受理均使用本地化文案或隐藏输出区，
 *   绝不直接展示 Host 写给 Agent 的英文观察文本，也不依赖英文字符串匹配。
 */
export function resolveCommandExecutionOutputPresentation(
  data: CommandExecutionPresentationData,
): CommandExecutionOutputPresentation {
  if (data.state === 'rejected') {
    if (data.kind === 'command_execution' && data.source === 'shell' && data.rejectionCode) {
      return { kind: 'empty', messageKey: SHELL_REJECTION_MESSAGE_KEYS[data.rejectionCode] };
    }
    if (data.kind === 'command_execution' && data.source === 'process') {
      return {
        kind: 'empty',
        messageKey: 'conversation.tool.command.actionRejected',
        params: { action: data.action },
      };
    }
    return { kind: 'empty', messageKey: 'conversation.tool.command.rejected' };
  }
  if (data.state === 'starting' || data.state === 'failed') {
    return { kind: 'none' };
  }
  if (data.kind === 'command_execution' && data.source === 'process' && data.effect === 'control_accepted') {
    return { kind: 'none' };
  }
  if (data.outputState === 'empty') {
    return {
      kind: 'empty',
      messageKey:
        data.state === 'running'
          ? 'conversation.tool.command.outputEmptyRunning'
          : 'conversation.tool.command.outputEmpty',
    };
  }
  if (data.outputState === 'unavailable') {
    return { kind: 'empty', messageKey: 'conversation.tool.command.outputUnavailable' };
  }
  if (data.observation.length > 0) {
    return { kind: 'output', text: data.observation };
  }
  return { kind: 'none' };
}

export function projectCommandIncompleteReasonKeys(
  reasons: readonly CommandOutputIncompleteReason[],
): readonly ConversationMessageKey[] {
  return reasons.map(reason => INCOMPLETE_REASON_KEYS[reason]);
}

export function projectCommandClipboardText(command: string, output: string): string {
  const commandLine = `$ ${command}`;
  return output.length === 0 ? commandLine : `${commandLine}\n${output}`;
}

export function formatCommandExecutionDuration(
  startedAtMs: number,
  settledAtMs: number,
  locale: string,
): string {
  const durationMs = settledAtMs - startedAtMs;
  if (durationMs < 1_000) {
    return new Intl.NumberFormat(locale, {
      style: 'unit',
      unit: 'millisecond',
      unitDisplay: 'short',
      maximumFractionDigits: 0,
    }).format(durationMs);
  }
  if (durationMs < 60_000) {
    return new Intl.NumberFormat(locale, {
      style: 'unit',
      unit: 'second',
      unitDisplay: 'short',
      maximumFractionDigits: 1,
    }).format(durationMs / 1_000);
  }
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'minute',
    unitDisplay: 'short',
    maximumFractionDigits: 1,
  }).format(durationMs / 60_000);
}

import type { WorkbenchNotice, WorkbenchRunStep } from '@app/schemas/workbench';
import { useActorDisplayNames } from '@/app/workflows/actor-names/useActorDisplayNames';
import { findCommandApprovalReasonMessage } from '@/domains/conversation/features/command-approval';
import { normalizeConversationError } from '@/domains/conversation/services/errorNormalizer';
import { useConversationLocalization } from '@/domains/conversation/ui/useConversationLocalization';
import { useToolStepText } from '@/domains/conversation/shared/execution-presentation';
import { readToolStatusFacts } from '@/domains/conversation/ui/tools/registry';
import { useWorkbenchLocalization, type WorkbenchPresentation } from '@/domains/workbench';

/** App 退出时还没做完的运行，重启后由 Host 以这个代码收口。 */
const RUN_ABANDONED = 'RUN_ABANDONED';

/**
 * Agent 名取自注册表；步骤优先用模型写的说明，没有时用对话状态行的同一套说法加上动作对象。
 */
export function useWorkbenchPresentation(): WorkbenchPresentation {
  const actorNames = useActorDisplayNames();
  const { conversationMessage } = useConversationLocalization();
  const { workbenchMessage } = useWorkbenchLocalization();
  const toolStepText = useToolStepText(readToolStatusFacts);

  function describeStep(step: WorkbenchRunStep | null): string {
    if (!step) return toolStepText(null);
    if (step.description) return step.description;
    const action = toolStepText(step.tool_name);
    return step.target ? `${action} ${step.target}` : action;
  }

  function describeApprovalReason(code: string): string | null {
    const key = findCommandApprovalReasonMessage(code);
    return key && conversationMessage(key);
  }

  function describeNoticeReason({ kind, reason }: WorkbenchNotice): string | null {
    if (reason === null) return null;
    if (kind === 'schedule_paused') {
      return workbenchMessage(reason === 'failures' ? 'workbench.notices.reasonScheduleFailures' : 'workbench.notices.reasonScheduleUnviewed');
    }
    if (reason === RUN_ABANDONED) return workbenchMessage('workbench.notices.reasonAppClosed');
    // 与对话里的错误提示同一套说法。没有对应说法的代码只剩一句泛泛的“出错了”，标题已经说过，不再重复。
    const describe = (event: unknown) => normalizeConversationError(event, { resolveMessage: conversationMessage }).userMessage;
    const text = describe({ error_code: reason });
    return text === describe(null) ? null : text;
  }

  return { describeApprovalReason, describeNoticeReason, agentName: agentId => actorNames.value.agentName(agentId), describeStep };
}

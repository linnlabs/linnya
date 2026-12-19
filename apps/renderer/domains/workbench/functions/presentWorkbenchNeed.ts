import type { WorkbenchNeed } from '@app/schemas/workbench';
import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';

export interface WorkbenchNeedText {
  readonly kind: string;
  readonly title: string;
  /** 帮用户判断轻重的一句补充：交付说明、推荐项、批准理由。 */
  readonly detail: string | null;
  readonly action: string;
}

/** 每件事先说要不要动手、动什么手。审批不显示命令原文，原文在对话的审批卡里看。 */
export function presentWorkbenchNeed(
  need: WorkbenchNeed,
  message: WorkbenchMessageResolver,
  describeApprovalReason: (code: string) => string | null,
): WorkbenchNeedText {
  switch (need.kind) {
    case 'question':
      return {
        kind: message('workbench.needs.question'),
        title: need.title,
        detail: need.question_count !== null && need.question_count > 1
          ? message('workbench.needs.questionCount', { count: need.question_count })
          : null,
        action: message('workbench.needs.actAnswer'),
      };
    case 'approval': {
      const reason = need.reason === null ? null : describeApprovalReason(need.reason);
      return {
        kind: message('workbench.needs.approval'),
        title: need.description ?? reason ?? message('workbench.needs.approvalUntitled'),
        detail: need.description === null ? null : reason,
        action: message('workbench.needs.actApprove'),
      };
    }
    case 'decision': {
      const { proposal } = need.card;
      const recommended = proposal.options.find(option => option.id === proposal.recommended_option_id);
      return {
        kind: message('workbench.needs.decision'),
        title: proposal.title,
        detail: recommended ? message('workbench.needs.recommended', { option: recommended.label }) : null,
        action: message('workbench.needs.actHandle'),
      };
    }
    case 'task':
      return {
        kind: message(`workbench.needs.${need.cause}`),
        title: need.title ?? message('workbench.needs.untitledTask'),
        detail: need.note,
        action: message(need.cause === 'review' ? 'workbench.needs.actReview' : 'workbench.needs.actHandle'),
      };
  }
}

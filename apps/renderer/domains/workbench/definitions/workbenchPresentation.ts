import type { ComputedRef, InjectionKey } from 'vue';
import type { WorkbenchNotice, WorkbenchRunStep, WorkbenchSource } from '@app/schemas/workbench';

/**
 * 总览领域不认识 Agent、工具和文档类型：它们的名字与说法归各自 owner，由 app 层页面取好交进来。
 */
export interface WorkbenchPresentation {
  readonly agentName: (agentId: string | null) => string;
  /** 把当前步骤说成人话；运行中但没有进行中的工具时传 null。 */
  readonly describeStep: (step: WorkbenchRunStep | null) => string;
  /** 汇总只给稳定代码；没有更多可说时返回 null，不把代码摆给用户看。 */
  readonly describeApprovalReason: (code: string) => string | null;
  readonly describeNoticeReason: (notice: WorkbenchNotice) => string | null;
}

export const WORKBENCH_PRESENTATION_KEY: InjectionKey<WorkbenchPresentation> = Symbol('workbench-presentation');

/** 这次没读到的来源。深处的区块据此区分“没有”“没启用”和“没读到”。 */
export const WORKBENCH_UNAVAILABLE_KEY: InjectionKey<ComputedRef<readonly WorkbenchSource[]>> = Symbol('workbench-unavailable');

/** 最近一次整次重读失败；上次结果仍在，但不能据此断言“没有”。 */
export const WORKBENCH_STALE_KEY: InjectionKey<ComputedRef<boolean>> = Symbol('workbench-stale');

/** 总览上点开的去处；怎么打开由 app 层导航决定。 */
export type WorkbenchTarget =
  /** `decisionCardId`：打开后定位到那张决策卡。 */
  | { readonly kind: 'conversation'; readonly projectId: string; readonly conversationId: string; readonly decisionCardId?: string }
  | { readonly kind: 'new-conversation'; readonly projectId: string }
  | { readonly kind: 'document'; readonly projectId: string; readonly documentId: string; readonly title: string }
  /** 文档里的一条记录，例如任务。 */
  | { readonly kind: 'record'; readonly projectId: string; readonly documentId: string; readonly recordId: string; readonly title: string }
  | { readonly kind: 'scheduled-task'; readonly projectId: string; readonly scheduledTaskId: string }
  | { readonly kind: 'project'; readonly projectId: string }
  | { readonly kind: 'plugins' };

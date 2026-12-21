import type { InactiveTaskPlugin } from './workbenchPorts';
import type { WorkbenchNeed } from '@app/schemas/workbench';
import type { WorkbenchBatch, WorkbenchBatchReply, WorkbenchBatchResult, WorkbenchBatchSkipReason } from '@app/schemas/workbench-batch';

export type BatchOutcome = WorkbenchBatchResult['results'][number]['outcome'];
export interface BatchSelection {
  readonly allProjects: boolean;
  readonly except: ReadonlySet<string>;
  readonly choices: ReadonlyMap<string, string>;
}

/** 只有用户能看完整清单。命令入口拿不到其他项目的标题、编号、方案和错误信息。 */
export interface NeedsReport {
  readonly entries: readonly {
    readonly id: string;
    readonly kind: WorkbenchNeed['kind'];
    readonly title: string | null;
    readonly action: 'approve' | 'choose' | WorkbenchBatchSkipReason;
    readonly option?: string;
    readonly outcome?: BatchOutcome | 'omitted';
  }[];
  readonly otherProjects: number;
  readonly state: 'list' | 'empty' | 'cancelled' | 'completed';
  /** 当前项目有任务文件、但提供任务的插件没启用或没安装时的插件。清单里没有任务，不等于没有任务待办。 */
  readonly inactiveTaskPlugin: InactiveTaskPlugin | null;
}

export interface BatchPlan extends Pick<WorkbenchBatch, 'items' | 'skipped'> {
  /** 材料版本只在 Host 保存，界面不能用刚更新的版本替换用户看到的版本。 */
  readonly decisions: ReadonlyMap<string, string>;
  readonly kinds: ReadonlyMap<string, WorkbenchNeed['kind']>;
}

export class NeedsRequestError extends Error {}

export interface WorkbenchBatches {
  list(projectId: string, signal: AbortSignal): Promise<NeedsReport>;
  confirm(input: {
    projectId: string; requester: WorkbenchBatch['requester']; selection: BatchSelection; signal: AbortSignal;
  }): Promise<NeedsReport>;
  pending(): WorkbenchBatch | null;
  reply(id: string, reply: WorkbenchBatchReply): Promise<WorkbenchBatchResult | 'closed' | 'invalid'>;
}

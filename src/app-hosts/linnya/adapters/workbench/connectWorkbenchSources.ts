import type Database from 'better-sqlite3';
import { subscribeToAnyRecordChange } from 'src/domains/semantic-layer';
import { connectWorkbenchChanges } from '../../application/workbench';
import { subscribeRunActivity, subscribeRunSteps } from '../persistence/run-activity-signal';
import { subscribeProgressDocumentChanges, subscribeProjectStatusChanges } from '../persistence/workbench';

/**
 * 总览要跟着变的事实：运行状态、审批、任务记录、项目状态、进展文档指定，以及运行中的工具步骤。
 * 定时任务、文档内容和插件启停已有各自发给界面的信号，由界面直接接，不在这里转发一遍。
 */
export function connectWorkbenchSources(db: Database.Database, input: {
  readonly subscribeApprovals: ((listener: () => void) => () => void) | undefined;
  /** 决策与派活等后接入的来源，各给一个订阅函数。 */
  readonly additional: readonly ((listener: () => void) => () => void)[];
  readonly publish: (stepOnly: boolean) => void;
  readonly onPublishFailure: (error: unknown) => void;
}): () => void {
  return connectWorkbenchChanges({
    subscribe: [
      listener => subscribeRunActivity(db, listener),
      listener => subscribeToAnyRecordChange(db, listener),
      listener => subscribeProgressDocumentChanges(db, listener),
      listener => subscribeProjectStatusChanges(db, listener),
      ...(input.subscribeApprovals ? [input.subscribeApprovals] : []),
      ...input.additional,
    ],
    subscribeSteps: listener => subscribeRunSteps(db, listener),
    publish: input.publish,
    onPublishFailure: input.onPublishFailure,
  });
}

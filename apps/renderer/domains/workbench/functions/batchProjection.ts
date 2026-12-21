import type { WorkbenchBatch, WorkbenchBatchItem, WorkbenchBatchResult } from '@app/schemas/workbench-batch';

type Skipped = WorkbenchBatch['skipped'][number];

export interface WorkbenchBatchGroup<Item> {
  readonly projectId: string;
  readonly projectName: string;
  readonly items: readonly Item[];
}

/** 按项目归组，组与组内都保持清单原来的顺序。 */
export function groupByProject<Item extends WorkbenchBatchItem | Skipped>(items: readonly Item[]): WorkbenchBatchGroup<Item>[] {
  const groups = new Map<string, { projectId: string; projectName: string; items: Item[] }>();
  for (const item of items) {
    const group = groups.get(item.project_id);
    if (group) group.items.push(item);
    else groups.set(item.project_id, { projectId: item.project_id, projectName: item.project_name, items: [item] });
  }
  return [...groups.values()];
}

/** `closed`：提交前清单已被撤下，什么都没有执行。 */
export type WorkbenchBatchOutcome =
  | { readonly kind: 'closed' }
  | { readonly kind: 'settled'; readonly done: number; readonly changed: number; readonly failed: number };

export function summarizeBatchResult(results: WorkbenchBatchResult['results']): WorkbenchBatchOutcome {
  const count = (outcome: WorkbenchBatchResult['results'][number]['outcome']) =>
    results.filter(result => result.outcome === outcome).length;
  return { kind: 'settled', done: count('done'), changed: count('changed'), failed: count('failed') };
}

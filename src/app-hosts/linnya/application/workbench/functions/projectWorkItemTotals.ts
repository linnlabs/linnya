import type { ProjectWorkItems } from '@linnya/plugin-host-contract/backend/projectWorkItems';
import type { WorkbenchTasks } from '@app/schemas/workbench';

export function projectTasks(items: ProjectWorkItems | undefined): WorkbenchTasks {
  return items?.state === 'ready' && items.sourceCount > 0
    ? {
        state: 'ready', table_count: items.sourceCount, counts: items.counts,
        overdue_count: items.overdueCount, due_soon_count: items.dueSoonCount, completed_count: items.completedCount,
      }
    : { state: 'no_table' };
}

/** 几个插件都贡献时按项目相加；只有一个来源时原样返回。 */
export function mergeWorkItems(sources: readonly (readonly ProjectWorkItems[])[]): ProjectWorkItems[] {
  const merged = new Map<string, ProjectWorkItems>();
  for (const item of sources.flat()) {
    const current = merged.get(item.projectId);
    if (current?.state !== 'ready' || item.state !== 'ready') {
      if (!current || item.state === 'ready') merged.set(item.projectId, item);
      continue;
    }
    merged.set(item.projectId, {
      ...current,
      sourceCount: current.sourceCount + item.sourceCount,
      overdueCount: current.overdueCount + item.overdueCount,
      dueSoonCount: current.dueSoonCount + item.dueSoonCount,
      completedCount: current.completedCount + item.completedCount,
      counts: {
        triage: current.counts.triage + item.counts.triage,
        todo: current.counts.todo + item.counts.todo,
        doing: current.counts.doing + item.counts.doing,
        review: current.counts.review + item.counts.review,
        done: current.counts.done + item.counts.done,
        uncategorized: current.counts.uncategorized + item.counts.uncategorized,
      },
      needs: [...current.needs, ...item.needs],
    });
  }
  return [...merged.values()];
}

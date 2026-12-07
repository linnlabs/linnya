import type { ManagementPage } from '../../../shared/features/projectManagement/messages';
import { baseFileType } from '../../../shared/manifest/basePlugin';

type ManagementTask = ManagementPage['tasks'][number];
type ManagementTable = ManagementPage['tables'][number];

// 顺序即分段标签的顺序：“等我处理”是页签计数的口径，放第一个并作为默认值。
export const managementFilters = [
  'waiting',
  'all',
  'todo',
  'doing',
  'review',
  'done',
  'canceled',
] as const;
export type ManagementFilter = (typeof managementFilters)[number];

export function isManagementFilter(value: string): value is ManagementFilter {
  return managementFilters.some(filter => filter === value);
}

export function matchesFilter(task: ManagementTask, filter: ManagementFilter) {
  if (filter === 'all') return true;
  return filter === 'waiting' ? task.waiting : task.category === filter;
}

export function filterCounts(tasks: readonly ManagementTask[]) {
  const counts: Record<ManagementFilter, number> = {
    waiting: 0,
    all: 0,
    todo: 0,
    doing: 0,
    review: 0,
    done: 0,
    canceled: 0,
  };
  for (const task of tasks)
    for (const filter of managementFilters) if (matchesFilter(task, filter)) counts[filter]++;
  return counts;
}

/** 表在文档树里带扩展名才能按路径访问，列表里只给人看名字。 */
export function tableDisplayName(name: string) {
  const { extension } = baseFileType;
  return name.endsWith(extension) && name.length > extension.length
    ? name.slice(0, -extension.length)
    : name;
}

/**
 * 只有绑定了任务角色的表才有进度（后端给 null 的是普通表）；有绑定但还没有行时也没有比例可言，
 * 两种情况都留空，避免出现“0/0”或孤零零的破折号。
 */
export function tableProgress(table: ManagementTable) {
  if (table.done === null || table.total === 0) return null;
  return {
    percent: `${Math.round((table.done / table.total) * 100)}%`,
    ratio: `${table.done} / ${table.total}`,
  };
}

export function presentTable(table: ManagementTable) {
  return { ...table, displayName: tableDisplayName(table.name), progress: tableProgress(table) };
}

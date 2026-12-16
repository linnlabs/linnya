import type { BaseWindowRow } from '@plugin/base/shared';
import type { ManagementPage } from '../../../shared/features/projectManagement/messages';
import { tableDisplayName } from '../../shared/functions/tableDisplayName';

export type ManagementTask = ManagementPage['tasks'][number];
export type ManagementTable = ManagementPage['tables'][number];
export type ManagementAssigneeLabel = Extract<
  NonNullable<ManagementTask['assignee']>,
  { label: string }
>['label'];

/** 与 management.css 中 `.base-management__row` 的固定 36px 行高保持一致。 */
export const MANAGEMENT_TASK_ROW_HEIGHT = 36;
/** 首次布局测量完成前或无尺寸测试环境使用的默认视口高度（约 12 行）。 */
export const MANAGEMENT_DEFAULT_VIEWPORT_HEIGHT = MANAGEMENT_TASK_ROW_HEIGHT * 12;
/** 复用 RowWindowCache 时使用的单列标识，确保块缓存与 LRU 淘汰逻辑完全一致。 */
export const MANAGEMENT_WINDOW_COLUMN_IDS = ['task'] as const;

// 顺序即分段标签的顺序：“等我处理”是页签计数的口径，放第一个并作为默认值。
export const managementFilters = [
  'waiting',
  'all',
  'todo',
  'doing',
  'review',
  'done',
  'canceled',
  // 状态没有类别的行（例如“暂停”“阻塞”这类未分类选项），放最后。
  'other',
] as const;
export type ManagementFilter = (typeof managementFilters)[number];
export type ManagementFilterCounts = Record<ManagementFilter, number>;

export function emptyFilterCounts(): ManagementFilterCounts {
  return {
    waiting: 0,
    all: 0,
    todo: 0,
    doing: 0,
    review: 0,
    done: 0,
    canceled: 0,
    other: 0,
  };
}

export function isManagementFilter(value: string): value is ManagementFilter {
  return managementFilters.some(filter => filter === value);
}

export function matchesFilter(task: ManagementTask, filter: ManagementFilter) {
  if (filter === 'all') return true;
  if (filter === 'waiting') return task.waiting;
  // 后端对没有类别的行给空字符串。
  return filter === 'other' ? task.category === '' : task.category === filter;
}

export function filterCounts(tasks: readonly ManagementTask[]): ManagementFilterCounts {
  const counts = emptyFilterCounts();
  for (const task of tasks)
    for (const filter of managementFilters) if (matchesFilter(task, filter)) counts[filter]++;
  return counts;
}

/**
 * 从 `op: 'tables'` 返回的表汇总直接推导 `all` / `done` / `doing` / `waiting` 计数，
 * 避免为了算标签数字去拉取整张任务列表；其余几个分类（待办、待审核、取消、其他）再按 `limit: 1` 窗口轻取 `total`。
 */
export function countsFromTables(
  tables: readonly ManagementTable[]
): Pick<ManagementFilterCounts, 'all' | 'done' | 'doing' | 'waiting'> {
  let all = 0;
  let done = 0;
  let doing = 0;
  let waiting = 0;
  for (const table of tables) {
    if (table.done === null) continue;
    all += table.total;
    done += table.done;
    doing += table.doing ?? 0;
    waiting += table.waiting ?? 0;
  }
  return { all, done, doing, waiting };
}

function isManagementAssigneeLabel(value: unknown): value is ManagementAssigneeLabel {
  return (
    value === 'base.creator.user' ||
    value === 'base.creator.external' ||
    value === 'base.management.unknownAssignee'
  );
}

/** 将后端窗口返回的任务行无损编码为 `BaseWindowRow`，以便直接复用网格的 `RowWindowCache`。 */
export function encodeManagementTaskToWindowRow(task: ManagementTask): BaseWindowRow {
  const assigneeName = typeof task.assignee === 'string' ? task.assignee : null;
  const assigneeLabel =
    task.assignee && typeof task.assignee === 'object' ? task.assignee.label : null;
  return {
    rowId: `${task.tableId}\0${task.rowId}`,
    version: 1,
    cells: {
      task: task.title,
      tableId: task.tableId,
      table: task.table,
      sourceRowId: task.rowId,
      status: task.status,
      category: task.category,
      waiting: task.waiting,
      note: task.note,
      stranded: task.stranded,
      assigneeName,
      assigneeLabel,
      due: task.due,
    },
  };
}

/** 从 `RowWindowCache` 缓存的 `BaseWindowRow` 还原结构化任务行，不依赖外部映射表，随 LRU 自动回收。 */
export function decodeWindowRowToManagementTask(row: BaseWindowRow): ManagementTask {
  const cells = row.cells;
  const assigneeName = typeof cells.assigneeName === 'string' ? cells.assigneeName : null;
  const assigneeLabel = isManagementAssigneeLabel(cells.assigneeLabel) ? cells.assigneeLabel : null;
  return {
    tableId: typeof cells.tableId === 'string' ? cells.tableId : '',
    table: typeof cells.table === 'string' ? cells.table : '',
    rowId: typeof cells.sourceRowId === 'string' ? cells.sourceRowId : row.rowId,
    title: typeof cells.task === 'string' ? cells.task : '',
    status: typeof cells.status === 'string' ? cells.status : '',
    category: typeof cells.category === 'string' ? cells.category : '',
    waiting: cells.waiting === true,
    note: typeof cells.note === 'string' ? cells.note : '',
    assignee: assigneeLabel ? { label: assigneeLabel } : assigneeName,
    due: typeof cells.due === 'string' ? cells.due : null,
    stranded: cells.stranded === 'unclaimed' || cells.stranded === 'undelivered' ? cells.stranded : null,
  };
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

export type PresentedManagementTable = ReturnType<typeof presentTable>;

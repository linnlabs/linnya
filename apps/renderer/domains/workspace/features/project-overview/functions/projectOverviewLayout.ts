import {
  PROJECT_OVERVIEW_COLUMN_IDS,
  PROJECT_OVERVIEW_LAYOUT_VERSION,
  type ProjectOverviewColumnId,
  type ProjectOverviewColumnLayout,
  type ProjectOverviewLayout,
  type ProjectOverviewSortKey,
} from '../definitions/projectOverview';

/** 列间距，须与样式变量 --project-overview-column-gap（--space-4）一致；用来算表格最小总宽。 */
export const PROJECT_OVERVIEW_COLUMN_GAP = 16;
export const PROJECT_OVERVIEW_MIN_COLUMN_WIDTH = 72;
export const PROJECT_OVERVIEW_MAX_COLUMN_WIDTH = 480;
export const PROJECT_OVERVIEW_MIN_NAME_WIDTH = 160;
export const PROJECT_OVERVIEW_MAX_NAME_WIDTH = 720;
// 14px 字号下约放 11 个汉字；更长的文件名截断，需要时拖宽。
const DEFAULT_NAME_WIDTH = 208;

// 默认显示的几列（名称 + 标签、来源、生成于、最近修改、待处理）连同列间距与行内边距，
// 要在 1280 宽窗口的主区（约 1020px，扣掉侧栏）里连同两侧留白放下，不出现横向滚动条；
// 总和变大前先看 projectOverviewFunctions.test.ts 里的这条约束。放不下的内容靠截断，列宽可以手动拖宽。
const DEFAULT_COLUMNS: readonly ProjectOverviewColumnLayout[] = [
  { id: 'tags', visible: true, width: 104 },
  // 位置默认不显示：多数项目层级浅，需要时在列设置里打开；按位置筛选不受影响。
  { id: 'location', visible: false, width: 120 },
  // 来源要放得下“Linnya Agent 的子任务”（13px 实测 136px）与英文“Subtask of Linnya Agent”（149px）；单元格没有内边距。
  { id: 'source', visible: true, width: 152 },
  { id: 'conversation', visible: true, width: 152 },
  { id: 'modified', visible: true, width: 136 },
  { id: 'pending', visible: true, width: 96 },
  { id: 'type', visible: false, width: 96 },
  { id: 'created', visible: false, width: 120 },
];

export const DEFAULT_PROJECT_OVERVIEW_LAYOUT: ProjectOverviewLayout = Object.freeze({
  version: PROJECT_OVERVIEW_LAYOUT_VERSION,
  nameWidth: DEFAULT_NAME_WIDTH,
  columns: DEFAULT_COLUMNS,
});

/** 一排列轨道占的总宽：各列宽加列间距。表格最小宽度和“默认列放得下”的约束都用它。 */
export function projectOverviewTracksWidth(widths: readonly number[]): number {
  return widths.reduce((sum, width) => sum + width, 0) + PROJECT_OVERVIEW_COLUMN_GAP * Math.max(0, widths.length - 1);
}

/** 表头从左到右的列：名称固定在最前，其后是显示中的列。工具条的排序菜单与表头用同一份顺序。 */
export function projectOverviewHeaderColumnIds(layout: ProjectOverviewLayout): ProjectOverviewSortKey[] {
  return ['name', ...layout.columns.filter(column => column.visible).map(column => column.id)];
}

export function clampNameWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_NAME_WIDTH;
  return Math.round(Math.min(PROJECT_OVERVIEW_MAX_NAME_WIDTH, Math.max(PROJECT_OVERVIEW_MIN_NAME_WIDTH, width)));
}

function isColumnId(value: unknown): value is ProjectOverviewColumnId {
  return typeof value === 'string' && PROJECT_OVERVIEW_COLUMN_IDS.some(id => id === value);
}

export function clampColumnWidth(width: number): number {
  if (!Number.isFinite(width)) return PROJECT_OVERVIEW_MIN_COLUMN_WIDTH;
  return Math.round(Math.min(PROJECT_OVERVIEW_MAX_COLUMN_WIDTH, Math.max(PROJECT_OVERVIEW_MIN_COLUMN_WIDTH, width)));
}

function readSavedColumn(value: unknown): ProjectOverviewColumnLayout | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (!isColumnId(record.id) || typeof record.visible !== 'boolean' || typeof record.width !== 'number') return null;
  return { id: record.id, visible: record.visible, width: clampColumnWidth(record.width) };
}

/**
 * 读回保存的配置：版本不对或格式坏了就用默认；认不出的列丢掉，新加的列按默认位置补上，
 * 保证每一列恰好出现一次。
 */
export function normalizeProjectOverviewLayout(saved: unknown): ProjectOverviewLayout {
  if (!saved || typeof saved !== 'object') return DEFAULT_PROJECT_OVERVIEW_LAYOUT;
  const record = saved as Record<string, unknown>;
  if (record.version !== PROJECT_OVERVIEW_LAYOUT_VERSION || !Array.isArray(record.columns)) {
    return DEFAULT_PROJECT_OVERVIEW_LAYOUT;
  }
  const columns: ProjectOverviewColumnLayout[] = [];
  const seen = new Set<ProjectOverviewColumnId>();
  for (const value of record.columns) {
    const column = readSavedColumn(value);
    if (!column || seen.has(column.id)) continue;
    seen.add(column.id);
    columns.push(column);
  }
  DEFAULT_COLUMNS.forEach((column, defaultIndex) => {
    if (seen.has(column.id)) return;
    const before = DEFAULT_COLUMNS.slice(0, defaultIndex).map(item => item.id);
    const insertAt = columns.reduce((index, item, position) => (before.includes(item.id) ? position + 1 : index), 0);
    columns.splice(insertAt, 0, column);
  });
  const nameWidth = typeof record.nameWidth === 'number' ? clampNameWidth(record.nameWidth) : DEFAULT_NAME_WIDTH;
  return { version: PROJECT_OVERVIEW_LAYOUT_VERSION, nameWidth, columns };
}

export function toggleProjectOverviewColumn(layout: ProjectOverviewLayout, id: ProjectOverviewColumnId): ProjectOverviewLayout {
  return {
    ...layout,
    columns: layout.columns.map(column => (column.id === id ? { ...column, visible: !column.visible } : column)),
  };
}

/** 列头菜单“隐藏此列”：只隐藏，不是切换（菜单只出现在显示着的列上，切换也会变成隐藏，但写明意图）。 */
export function hideProjectOverviewColumn(layout: ProjectOverviewLayout, id: ProjectOverviewColumnId): ProjectOverviewLayout {
  return {
    ...layout,
    columns: layout.columns.map(column => (column.id === id ? { ...column, visible: false } : column)),
  };
}

/** 把一列移到另一列的位置；只在显示的列之间拖动，隐藏的列保持相对位置。 */
export function moveProjectOverviewColumn(
  layout: ProjectOverviewLayout,
  id: ProjectOverviewColumnId,
  targetId: ProjectOverviewColumnId,
): ProjectOverviewLayout {
  if (id === targetId) return layout;
  const columns = [...layout.columns];
  const from = columns.findIndex(column => column.id === id);
  const to = columns.findIndex(column => column.id === targetId);
  if (from < 0 || to < 0) return layout;
  const [moved] = columns.splice(from, 1);
  if (!moved) return layout;
  columns.splice(to, 0, moved);
  return { ...layout, columns };
}

export function resizeProjectOverviewName(layout: ProjectOverviewLayout, width: number): ProjectOverviewLayout {
  return { ...layout, nameWidth: clampNameWidth(width) };
}

export function resizeProjectOverviewColumn(
  layout: ProjectOverviewLayout,
  id: ProjectOverviewColumnId,
  width: number,
): ProjectOverviewLayout {
  return {
    ...layout,
    columns: layout.columns.map(column => (column.id === id ? { ...column, width: clampColumnWidth(width) } : column)),
  };
}

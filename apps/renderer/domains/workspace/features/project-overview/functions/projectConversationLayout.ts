import { isRecord } from '@linnya/foundation';
import {
  PROJECT_CONVERSATION_COLUMN_IDS,
  type ProjectConversationColumnId,
  type ProjectConversationColumnWidths,
} from '../definitions/projectConversations';
import {
  PROJECT_OVERVIEW_MAX_COLUMN_WIDTH,
  PROJECT_OVERVIEW_MAX_NAME_WIDTH,
  PROJECT_OVERVIEW_MIN_NAME_WIDTH,
} from './projectOverviewLayout';

/*
 * 标题列与文件页名称列同一套上下限。默认 200px（14px 约 12 个汉字）：1400px 宽的窗口里详情栏
 * 占去右侧后，表格可用约 712px，六列默认宽度加列间距正好放下，不出现水平滚动；更长的标题截断，
 * 需要时拖宽。其余列的默认宽度放得下表头和常见取值，“轮次”只有两三位数字，所以下限比文件页的
 * 普通列（72px）低。详情栏的收起阈值按这组默认宽度算（ProjectConversations.css 的 1076px），改这里要同步改那里。
 */
export const DEFAULT_PROJECT_CONVERSATION_COLUMN_WIDTHS: ProjectConversationColumnWidths = Object.freeze({
  title: 200,
  agent: 96,
  turns: 48,
  documents: 88,
  activity: 104,
  storage: 80,
});
const MIN_COLUMN_WIDTH = 48;

export function clampProjectConversationColumnWidth(id: ProjectConversationColumnId, width: number): number {
  const fallback = DEFAULT_PROJECT_CONVERSATION_COLUMN_WIDTHS[id];
  if (!Number.isFinite(width)) return fallback;
  const [min, max] = id === 'title'
    ? [PROJECT_OVERVIEW_MIN_NAME_WIDTH, PROJECT_OVERVIEW_MAX_NAME_WIDTH]
    : [MIN_COLUMN_WIDTH, PROJECT_OVERVIEW_MAX_COLUMN_WIDTH];
  return Math.round(Math.min(max, Math.max(min, width)));
}

/** 读回本机保存的列宽：认不出或缺的列用默认宽度，越界的按上下限收回。 */
export function normalizeProjectConversationColumnWidths(saved: unknown): ProjectConversationColumnWidths {
  const record: Readonly<Record<string, unknown>> = isRecord(saved) ? saved : {};
  const widths = { ...DEFAULT_PROJECT_CONVERSATION_COLUMN_WIDTHS };
  for (const id of PROJECT_CONVERSATION_COLUMN_IDS) {
    const value = record[id];
    if (typeof value === 'number') widths[id] = clampProjectConversationColumnWidth(id, value);
  }
  return widths;
}

export function resizeProjectConversationColumn(
  widths: ProjectConversationColumnWidths,
  id: ProjectConversationColumnId,
  width: number,
): ProjectConversationColumnWidths {
  return { ...widths, [id]: clampProjectConversationColumnWidth(id, width) };
}

import type { BaseColumnTypeId } from '@plugin/base/shared';
import type { BaseGridColumn } from '../../grid';
import { recordTitleColumn } from '../../../../shared/features/baseDocument/recordTitle';
import type { RecordDetailMessageKey } from '../definitions/recordDetailMessages';
import type {
  BaseRecordDetailBacklinkGroup,
  BaseRecordDetailBacklinkItem,
  BaseRecordDetailFieldEntry,
} from '../definitions/recordDetailTypes';

/**
 * 合并可见列与隐藏列（按可见列在先、隐藏列在后且按 `id` 去重），保证详情面板完整展示全部列。
 */
export function mergeAllDetailColumns(
  visibleColumns: readonly BaseGridColumn[],
  hiddenColumns: readonly BaseGridColumn[] = []
): readonly BaseRecordDetailFieldEntry[] {
  const seen = new Set<string>();
  const merged: BaseRecordDetailFieldEntry[] = [];
  for (const column of visibleColumns) {
    if (seen.has(column.id)) continue;
    seen.add(column.id);
    merged.push({ column, hidden: false });
  }
  for (const column of hiddenColumns) {
    if (seen.has(column.id)) continue;
    seen.add(column.id);
    merged.push({ column, hidden: true });
  }
  return merged;
}

/**
 * 拆分顶部标题列与正文列。标题列取整表布局的第一个文字列，没有文字列时取视图首列；
 * 调用方给出已解析的 titleColumnId 时以它为准。标题列不再重复列入正文。
 */
export function splitDetailTitleAndFields(
  entries: readonly BaseRecordDetailFieldEntry[],
  titleColumnId?: string | null
): {
  readonly titleEntry: BaseRecordDetailFieldEntry | null;
  readonly fieldEntries: readonly BaseRecordDetailFieldEntry[];
} {
  if (entries.length === 0) {
    return { titleEntry: null, fieldEntries: [] };
  }
  const resolvedId =
    titleColumnId === undefined
      ? recordTitleColumn(entries.map(entry => entry.column))?.id
      : titleColumnId;
  const titleEntry =
    resolvedId == null
      ? null
      : (entries.find(entry => entry.column.id === resolvedId) ?? null);
  return {
    titleEntry,
    fieldEntries: titleEntry ? entries.filter(entry => entry !== titleEntry) : [...entries],
  };
}

/**
 * 优先使用后端返回的 `fieldLabel`，否则按本表列标题兜底，避免跨表引用露出原始字段 UUID。
 */
export function resolveBacklinkFieldLabel(
  fieldId: string,
  entries: readonly BaseRecordDetailFieldEntry[],
  fieldLabel?: string
): string {
  const trimmed = fieldLabel?.trim();
  if (trimmed) return trimmed;
  const matched = entries.find(entry => entry.column.id === fieldId);
  return matched ? matched.column.label : fieldId;
}

/**
 * 字段在详情里算不算“未填写”：按网格同一套显示文字判断（各类型的空值都格式化为空串）。
 * 勾选列的未勾选本身就是一个值，照常显示勾选框，不算未填写。
 */
export function isDetailFieldEmpty(type: BaseColumnTypeId, formattedText: string): boolean {
  if (type === 'checkbox') return false;
  return formattedText.trim() === '';
}

/** 放大查看两栏排布时独占一行的字段：图片，以及多行或较长的文字。 */
export function isDetailFieldWide(column: BaseGridColumn, formattedText: string): boolean {
  if (column.type === 'image') return true;
  if (column.type !== 'text') return false;
  return column.settings?.multiline === true || formattedText.length >= 48 || formattedText.includes('\n');
}

/**
 * 位置行的参数：说明这条记录在哪个列表里排第几。没有视图名（旧格式的表只有一个隐式视图）时只给序号。
 * index 为 null 表示记录不在当前视图的结果里（被筛选掉或已移入回收站）。
 */
export interface DetailPositionMessage {
  readonly key: Extract<
    RecordDetailMessageKey,
    'base.detail.position' | 'base.detail.positionNoView' | 'base.detail.outOfView' | 'base.detail.outOfViewNoView'
  >;
  readonly params: Readonly<Record<string, string | number>>;
}

export function resolveDetailPositionMessage(input: {
  readonly viewName: string | undefined;
  readonly index: number | null;
  readonly total: number;
  /** 位置是否已由读取结果确认；未确认（首读进行中或读取失败）时不猜测“不在当前结果中”。 */
  readonly resolved?: boolean;
}): DetailPositionMessage | null {
  if (input.resolved === false) return null;
  const view = input.viewName?.trim();
  if (input.index === null) {
    return view
      ? { key: 'base.detail.outOfView', params: { view } }
      : { key: 'base.detail.outOfViewNoView', params: {} };
  }
  const params = { current: input.index + 1, total: input.total };
  return view
    ? { key: 'base.detail.position', params: { ...params, view } }
    : { key: 'base.detail.positionNoView', params };
}

/**
 * “关联到此记录”分区只在真有内容时出现：数据源能反查且至少有一条，或者反查失败需要就地说明。
 * 没有引用时不放一个空分区，免得用户以为这里该填什么。
 */
export function shouldShowBacklinksSection(input: {
  readonly available: boolean;
  readonly count: number;
  readonly hasError: boolean;
}): boolean {
  return input.available && (input.count > 0 || input.hasError);
}

/**
 * 详情面板常驻在浮层栈里，Esc 是否由它关闭：焦点在面板内、焦点不在任何元素上，或放大查看盖住了表格时才关；
 * 焦点在网格等别处时把 Esc 留给那里（例如网格清选区），不能顺手关掉详情。
 */
export function shouldDetailCloseOnEscape(input: {
  readonly panel: HTMLElement | null;
  readonly target: EventTarget | null;
  readonly expanded: boolean;
}): boolean {
  if (input.expanded) return true;
  const target = input.target;
  if (!(target instanceof Node)) return true;
  if (target.nodeType === Node.DOCUMENT_NODE) return true;
  if (target instanceof HTMLElement && target === target.ownerDocument.body) return true;
  return Boolean(input.panel?.contains(target));
}

/** 每组先显示的行数，其余点“查看全部”展开。 */
export const BACKLINK_GROUP_PREVIEW = 5;

/**
 * 被引用按“来源表 · 关系列”分组：同一张表经不同关系列指过来，含义不同（例如“依据”和“涉及人物”），分开列。
 * 组按首次出现的先后排；组内改后未动的行排前，其余保持宿主给的顺序。
 */
export function groupBacklinks(
  items: readonly BaseRecordDetailBacklinkItem[]
): BaseRecordDetailBacklinkGroup[] {
  const groups = new Map<string, BaseRecordDetailBacklinkItem[]>();
  for (const item of items) {
    const key = `${item.source?.containerId ?? ''}:${item.fieldId}`;
    const list = groups.get(key);
    if (list) list.push(item);
    else groups.set(key, [item]);
  }
  return [...groups].map(([key, list]) => {
    const stale = list.filter(item => item.staleSince !== null);
    return {
      key,
      tableName: list[0].source?.tableName ?? null,
      fieldLabel: list[0].fieldLabel,
      items: [...stale, ...list.filter(item => item.staleSince === null)],
      staleCount: stale.length,
      staleSince: stale[0]?.staleSince ?? null,
    };
  });
}

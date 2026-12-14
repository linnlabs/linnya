import type { BaseRowWindowSource, BaseWindowRow } from '../../../shared/definitions/rowWindow';
import type { BaseView } from '../../../shared/definitions/view';
import type { GridGroupSection } from '../grid';

export interface GroupedDetailSource extends BaseRowWindowSource {
  /** 返回该行当前在详情里停靠的分组键；未知或非当前行时返回 null。 */
  readonly getCurrentGroupKeyId: (rowId: string) => string | null;
  /** 从视图显式打开某一行时清除旧的组内浏览记忆，改按当前选中格所在分组重新定位。 */
  readonly preferActiveGroup: () => void;
}

/** 按当前网格选中格反推所在分组键；仅当选中格正是目标行时生效。 */
export function resolveGroupKeyIdForCell(
  sections: readonly GridGroupSection[],
  cell: { readonly rowId: string | null; readonly rowIndex: number } | null,
  rowId: string
): string | null {
  if (!cell || cell.rowId !== rowId) return null;
  return (
    sections.find(
      s => cell.rowIndex >= s.firstDataFlatIndex && cell.rowIndex <= s.endFlatIndex
    )?.keyId ?? null
  );
}

/** 详情只对带视图筛选的查询使用屏幕顺序。反查、已移出视图的记录仍按全表身份读取。 */
export function groupedDetail(
  source: BaseRowWindowSource,
  grouping: NonNullable<BaseView['group']>,
  sections: readonly GridGroupSection[],
  active: () => { rowId: string | null; rowIndex: number } | null
): GroupedDetailSource {
  let offset = 0;
  const groups = sections
    .filter(s => s.visibleDataCount)
    .map(section => {
      const start = offset;
      offset += section.visibleDataCount;
      return {
        section,
        start,
        end: offset,
        group: { columnId: grouping.columnId, key: section.key },
      };
    });
  let last: { rowId: string; keyId: string } | undefined;
  return {
    ...source,
    getCurrentGroupKeyId: rowId => (last?.rowId === rowId ? last.keyId : null),
    preferActiveGroup: () => {
      last = undefined;
    },
    count: query => (query.filter ? Promise.resolve(offset) : source.count(query)),
    async locate(query, rowId) {
      if (!query.filter) return source.locate(query, rowId);
      const cell = active();
      const preferred =
        last?.rowId === rowId
          ? last.keyId
          : (resolveGroupKeyIdForCell(sections, cell, rowId) ?? undefined);
      // 多选行可出现在多个组；优先从刚浏览或展开的那张卡片继续。
      const first = groups.find(g => g.section.keyId === preferred);
      for (const g of first ? [first, ...groups.filter(other => other !== first)] : groups) {
        const index = await source.locate(
          { ...query, groupDateUnit: grouping.dateUnit, group: g.group },
          rowId
        );
        if (index !== null) {
          last = { rowId, keyId: g.section.keyId };
          return g.start + index;
        }
      }
      return null;
    },
    async readWindow(request) {
      if (!request.filter) return source.readWindow(request);
      const { window } = request;
      const start = window.kind === 'range' ? window.start : Number(window.after);
      if (!Number.isSafeInteger(start) || start < 0) throw new Error('分组详情窗口序号无效。');
      const end = Math.min(start + window.limit, offset),
        rows: BaseWindowRow[] = [];
      for (const g of groups) {
        if (g.end <= start) continue;
        if (g.start >= end) break;
        const from = Math.max(start, g.start),
          limit = Math.min(end, g.end) - from;
        const page = await source.readWindow({
          ...request,
          groupDateUnit: grouping.dateUnit,
          group: g.group,
          window: { kind: 'range', start: from - g.start, limit },
        });
        if (window.limit === 1 && page.rows[0])
          last = { rowId: page.rows[0].rowId, keyId: g.section.keyId };
        rows.push(...page.rows);
      }
      return { start, rows, nextCursor: end < offset ? String(end) : null };
    },
  };
}

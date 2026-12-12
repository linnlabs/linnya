import type { BaseRowWindowSource, BaseWindowRow } from '../../../shared/definitions/rowWindow';
import type { BaseView } from '../../../shared/definitions/view';
import type { GridGroupSection } from '../grid';

/** 详情只对带视图筛选的查询使用屏幕顺序。反查、已移出视图的记录仍按全表身份读取。 */
export function groupedDetail(
  source: BaseRowWindowSource,
  grouping: NonNullable<BaseView['group']>,
  sections: readonly GridGroupSection[],
  active: () => { rowId: string | null; rowIndex: number } | null
): BaseRowWindowSource {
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
    count: query => (query.filter ? Promise.resolve(offset) : source.count(query)),
    async locate(query, rowId) {
      if (!query.filter) return source.locate(query, rowId);
      const cell = active();
      const preferred =
        last?.rowId === rowId
          ? last.keyId
          : cell?.rowId === rowId
            ? sections.find(
                s => cell.rowIndex >= s.firstDataFlatIndex && cell.rowIndex <= s.endFlatIndex
              )?.keyId
            : undefined;
      // 多选行可出现在多个组；优先从刚浏览或展开的那张卡片继续。
      const first = groups.find(g => g.section.keyId === preferred);
      for (const g of first ? [first, ...groups.filter(other => other !== first)] : groups) {
        const index = await source.locate(
          { ...query, groupDateUnit: grouping.dateUnit, group: g.group },
          rowId
        );
        if (index !== null) return g.start + index;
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

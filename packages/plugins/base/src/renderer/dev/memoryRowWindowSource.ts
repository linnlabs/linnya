import { resolveFilter } from '../../shared/features/rowWindow/filter';
import { sleep } from '@linnya/foundation';
import type {
  BaseRowChange,
  BaseRowQuery,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';

interface MemorySourceOptions {
  readonly rows: number;
  readonly columns: number;
  readonly delayMs: number;
}

type SampleValue = string | number | null;
interface EditedRow {
  readonly version: number;
  readonly cells: Map<string, SampleValue>;
}

function natural(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} 必须是非负整数。`);
  return value;
}

function compareSample(a: SampleValue, b: SampleValue): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : 1;
  return typeof a === 'number' ? -1 : 1;
}

export function createMemoryRowWindowSource(options: MemorySourceOptions) {
  const rows = natural(options.rows, 'rows');
  const columns = natural(options.columns, 'columns');
  const delay = natural(options.delayMs, 'delayMs');
  const containerId = 'sample';
  const columnIds = Array.from({ length: columns }, (_, index) => `c${index}`);
  const columnIndex = new Map(columnIds.map((id, index) => [id, index]));
  const edited = new Map<number, EditedRow>();
  const listeners = new Set<(change: BaseRowChange) => void>();
  let sorted: { key: string; indices: number[] } | undefined;

  function requireContainer(id: string) {
    if (id !== containerId) throw new RangeError('找不到合成数据容器。');
  }
  function requireColumn(id: string) {
    const index = columnIndex.get(id);
    if (index === undefined) throw new RangeError(`找不到合成列 ${id}。`);
    return index;
  }
  function rowNumber(rowId: string): number | null {
    const index = Number(rowId.slice(1));
    return Number.isSafeInteger(index) && index >= 0 && index < rows && rowId === `r${index}`
      ? index
      : null;
  }
  function valueAt(row: number, column: number): SampleValue {
    const written = edited.get(row)?.cells.get(columnIds[column]);
    if (written !== undefined) return written;
    if (column === 0) return `资料 ${row + 1}`;
    if (column % 2 === 1) return (row * 37 + column) % 100000;
    return `分组 ${(row + column) % 17}`;
  }
  function orderFor(query: BaseRowQuery) {
    requireContainer(query.containerId);
    // 手动顺序直接按行号定位，即使百万行也不分配全表。显式排序只缓存一份行号索引。
    const unsupported = (): never => {
      throw new Error('合成数据源只支持标量等值合取。');
    };
    const filter = query.filter && resolveFilter(query.filter, () => true, unsupported);
    if (query.group || (filter?.kind === 'any' && filter.terms.length !== 1)) unsupported();
    const terms = (filter?.terms ?? []).map(t => {
      if (t.kind !== 'equals') return unsupported();
      return { fieldId: t.fieldId, value: t.value, column: requireColumn(t.fieldId) };
    });
    if (!query.sorts.length && !terms.length) return undefined;
    const keys = query.sorts.map(
      sort => [requireColumn(sort.columnId), sort.direction === 'asc' ? 1 : -1] as const
    );
    const key = JSON.stringify([keys, terms]);
    if (sorted?.key !== key) {
      const indices = Array.from({ length: rows }, (_, index) => index).filter(i =>
        terms.every(t => {
          const value = valueAt(i, t.column);
          if (typeof value === 'string' && typeof t.value === 'string')
            return (
              value.normalize('NFKC').toLowerCase() === t.value.normalize('NFKC').toLowerCase()
            );
          return value === t.value;
        })
      );
      indices.sort((a, b) => {
        for (const [column, direction] of keys) {
          const cmp = compareSample(valueAt(a, column), valueAt(b, column));
          if (cmp !== 0) return direction * cmp;
        }
        return a - b;
      });
      sorted = { key, indices };
    }
    return sorted;
  }
  const source: BaseRowWindowSource = {
    async readWindow(query) {
      const { window } = query;
      if (natural(window.limit, 'limit') === 0) throw new RangeError('窗口至少要请求一行。');
      const projection = query.columnIds.map(id => [id, requireColumn(id)] as const);
      // 一个请求就是一个数据块。请求独立到货，缓存、合并和预取属于网格。
      if (delay > 0) await sleep(delay);
      const order = orderFor(query);
      const prefix = `${order?.key ?? 'manual'}:`;
      const total = order?.indices.length ?? rows;
      let start: number;
      if (window.kind === 'range') {
        start = Math.min(total, natural(window.start, 'start'));
      } else {
        const offset = window.after.slice(prefix.length);
        const next = Number(offset);
        if (
          !window.after.startsWith(prefix) ||
          !Number.isSafeInteger(next) ||
          next < 0 ||
          String(next) !== offset
        )
          throw new RangeError('游标不属于当前窗口查询。');
        // 编辑可使锚行退出筛选。与记录端口重定位一致，继续读取原窗口的下一行号。
        start = Math.min(next, total);
      }
      const page: BaseWindowRow[] = [];
      for (let i = start; i < Math.min(total, start + window.limit); i++) {
        const index = order ? order.indices[i] : i;
        page.push({
          rowId: `r${index}`,
          version: edited.get(index)?.version ?? 1,
          cells: Object.fromEntries(projection.map(([id, column]) => [id, valueAt(index, column)])),
        });
      }
      const nextCursor = start + page.length < total ? prefix + (start + page.length) : null;
      return { start, rows: page, nextCursor };
    },
    async count(query) {
      return orderFor(query)?.indices.length ?? rows;
    },
    async locate(query, rowId) {
      const order = orderFor(query);
      const index = rowNumber(rowId);
      if (index === null || !order) return index;
      const position = order.indices.indexOf(index);
      return position < 0 ? null : position;
    },
    subscribe(id, listener) {
      requireContainer(id);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async writeCell({ containerId: id, rowId, columnId, expectedVersion, value, expectedValue }) {
      const index = rowNumber(rowId);
      const column = columnIndex.get(columnId);
      if (id !== containerId || index === null || column === undefined) {
        return { ok: false, code: 'not_found', message: '找不到目标单元格。' };
      }
      const current = edited.get(index);
      const currentVersion = current?.version ?? 1;
      if (expectedVersion !== currentVersion && valueAt(index, column) !== expectedValue) {
        return { ok: false, code: 'version_conflict', message: '行版本已变化，请重新读取。' };
      }
      if (value !== null && typeof value !== 'number' && typeof value !== 'string') {
        return { ok: false, code: 'invalid_value', message: '合成数据只接受文字、数字或空值。' };
      }
      const version = currentVersion + 1;
      const cells = current?.cells ?? new Map<string, SampleValue>();
      cells.set(columnId, value);
      edited.set(index, { version, cells });
      sorted = undefined;
      for (const listener of listeners) listener({ containerId, rowId, version });
      return { ok: true, result: { rowId, columnId, version } };
    },
  };
  return { containerId, columnIds, source };
}

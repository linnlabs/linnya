import type { SemanticRecordGroupKey } from '@plugin/backend/semanticRecords';
import type { BaseColumn } from '../baseDocument/layout';
import type { BaseGroupOrder } from '../../../shared/definitions/view';

interface Group {
  readonly key: SemanticRecordGroupKey;
  readonly count: number;
  readonly label?: string | null;
}
type Rank = string | number;

/** 空值和目标不可用不是某个取值，任何顺序下都排在最后，空值在末尾。 */
const tail = ({ key }: Group) =>
  key === null ? 2 : typeof key === 'object' && key.kind === 'unavailable' ? 1 : 0;

/**
 * 组的先后只由这里决定，网格、画廊、看板和命令行拿到同一个顺序。
 * 选项类列按选项定义的先后，关系列按目标标题，其余按组键；组键与视图排序用的是同一种键，
 * 所以“按编号分组”和“按编号排序”的先后一致。
 */
export function orderGroups<T extends Group>(
  groups: readonly T[],
  column: BaseColumn,
  options: readonly { readonly id: string }[],
  order: BaseGroupOrder = 'asc'
): T[] {
  const ranks = new Map(options.map((option, index) => [option.id, index]));
  const choice =
    column.type === 'select' || column.type === 'status' || column.type === 'multi_select';
  const rank = ({ key, label }: T): Rank => {
    if (choice) return ranks.get(String(key)) ?? options.length;
    if (typeof key === 'object') return label ?? '';
    return typeof key === 'boolean' ? Number(key) : key;
  };
  const byRank = (a: Rank, b: Rank) =>
    column.type === 'relation'
      ? String(a).localeCompare(String(b), 'zh-CN')
      : a < b
        ? -1
        : a > b
          ? 1
          : 0;
  return [...groups].sort((a, b) => {
    const last = tail(a) - tail(b);
    if (last !== 0) return last;
    const value = byRank(rank(a), rank(b));
    if (order === 'count') return b.count - a.count || value;
    return order === 'desc' ? -value : value;
  });
}

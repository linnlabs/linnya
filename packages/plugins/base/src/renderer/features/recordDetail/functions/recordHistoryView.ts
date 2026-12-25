import { formatDetailTime } from './formatDetailTime';
import type {
  BaseColumnTypeId,
  BaseRowHistory,
  BaseRowHistoryActor,
  BaseRowHistoryChange,
} from '@plugin/base/shared';
import type { BaseGridColumn, GridTranslateFn } from '../../grid';
import {
  formatRecordDetailMessage,
  type RecordDetailMessageKey,
} from '../definitions/recordDetailMessages';

type Translate = (key: RecordDetailMessageKey, params?: Record<string, string>) => string;

export interface RecordHistoryChangeView {
  readonly columnId: string;
  readonly label: string;
  /** 新建时只有填入的值，没有“改前”。 */
  readonly beforeText: string | null;
  readonly afterText: string;
  /** 数值、金额、日期、百分比等短标量列整体换行，不从值中间拆断；长文字类仍可任意处折行。 */
  readonly keepValueTogether: boolean;
  /** 可恢复时带上要写回的列和旧值。 */
  readonly restore: { readonly column: BaseGridColumn; readonly value: BaseRowHistoryChange['before'] } | null;
}

/**
 * 改动记录里哪些列的值属于短标量，放不下时作为整体换行、不从中间拆断。
 * 按列类型穷举决定，不按值的内容猜测；新增列类型时由类型检查强制归类。
 */
const ATOMIC_HISTORY_COLUMN_TYPES: Readonly<Record<BaseColumnTypeId, boolean>> = {
  number: true,
  currency: true,
  percent: true,
  rating: true,
  autonumber: true,
  date: true,
  datetime: true,
  created_time: true,
  modified_time: true,
  checkbox: true,
  color: true,
  phone: true,
  text: false,
  url: false,
  email: false,
  select: false,
  multi_select: false,
  status: false,
  relation: false,
  image: false,
  file: false,
  assignee: false,
  modified_by: false,
  recurrence: false,
};

export function isAtomicHistoryColumnType(type: BaseColumnTypeId | undefined): boolean {
  return type ? ATOMIC_HISTORY_COLUMN_TYPES[type] : false;
}
export interface RecordHistoryEntryView {
  readonly key: number;
  readonly who: string;
  readonly conversationId: string | null;
  readonly when: string;
  /** 新建、回收、恢复这类整行动作的说明；改格子时为 null，看 changes。 */
  readonly summary: string | null;
  readonly changes: readonly RecordHistoryChangeView[];
}

/**
 * 把宿主账目换成详情栏要显示的条目。列名以当前表头为准（改过名的列显示新名）；
 * 恢复要同时满足：宿主说旧值仍合当前列定义，且这列现在在详情里可编辑。
 */
export function buildRecordHistoryView(
  history: BaseRowHistory,
  columns: readonly BaseGridColumn[],
  canEdit: (column: BaseGridColumn) => boolean,
  translate: GridTranslateFn
): RecordHistoryEntryView[] {
  const t: Translate = (key, params) => formatRecordDetailMessage(translate, key, params);
  const byId = new Map(columns.map(column => [column.id, column]));
  const labelOf = (id: string, fallback: string | null) => byId.get(id)?.label ?? fallback ?? id;
  const empty = t('base.detail.emptyFieldValue');
  return history.entries.map(entry => {
    const created = entry.action === 'create';
    const changes = (entry.changes ?? []).map(change => {
      const column = byId.get(change.columnId);
      return {
        columnId: change.columnId,
        label: labelOf(change.columnId, change.label),
        beforeText: created ? null : change.beforeText || empty,
        afterText: change.afterText || empty,
        keepValueTogether: isAtomicHistoryColumnType(column?.type),
        restore:
          !created && change.restorable && column && canEdit(column)
            ? { column, value: change.before }
            : null,
      };
    });
    return {
      key: entry.entryId,
      who: actorText(entry.actor, t),
      conversationId: entry.actor.conversationId,
      when: formatDetailTime(entry.at),
      summary: summaryOf(entry, labelOf, t),
      changes,
    };
  });
}

function summaryOf(
  entry: BaseRowHistory['entries'][number],
  labelOf: (id: string, fallback: string | null) => string,
  t: Translate
) {
  if (entry.action === 'create') return t('base.detail.historyCreated');
  if (entry.action === 'trash') return t('base.detail.historyTrashed');
  if (entry.action === 'restore') return t('base.detail.historyRestoredRow');
  // 宿主每行只留最近 50 版快照，更早一条的旧值已经没有，只说改了哪几列。
  if (entry.changes === null)
    return t('base.detail.historyValuesGone', {
      columns: entry.columnIds.map(id => labelOf(id, null)).join('、'),
    });
  return null;
}

function actorText(
  actor: BaseRowHistoryActor,
  t: Translate
) {
  switch (actor.kind) {
    case 'user':
      return t('base.detail.historyYou');
    case 'agent':
      return actor.name ?? t('base.detail.historyAgent');
    case 'automation':
      return t('base.detail.historyAutomation');
    case 'plugin':
      return t('base.detail.historyPlugin');
    case 'external':
      return actor.name ?? t('base.detail.historyExternal');
  }
}

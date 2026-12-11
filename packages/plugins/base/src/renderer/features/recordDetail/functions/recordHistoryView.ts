import { formatHistoryTime } from '@app/schemas';
import type { BaseRowHistory, BaseRowHistoryActor, BaseRowHistoryChange } from '@plugin/base/shared';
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
  /** 可恢复时带上要写回的列和旧值。 */
  readonly restore: { readonly column: BaseGridColumn; readonly value: BaseRowHistoryChange['before'] } | null;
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
      when: formatHistoryTime(entry.at, { locale: documentLocale() }),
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
    case 'plugin':
      return t('base.detail.historyPlugin');
    case 'external':
      return actor.name ?? t('base.detail.historyExternal');
  }
}

function documentLocale() {
  return typeof document !== 'undefined' && document.documentElement.lang
    ? document.documentElement.lang
    : 'zh-CN';
}

import type {
  PresentationComparedPage,
  PresentationPageComparison,
  PresentationVersionComparison,
} from '@plugin/slides/shared/presentationVersionComparison';
import type { SlidesHistoryMessage } from '../definitions/historyMessages';

export type VersionComparisonSide = 'before' | 'after';

/** 对比列表里要画出来的一页；某一边没有这一页时为 null。 */
export interface ComparedPageRow {
  readonly kind: 'pages';
  readonly key: string;
  /** “第 3 页”“当前第 4 页”。 */
  readonly page: string;
  /** “有改动”“后来新增，恢复后会去掉”。 */
  readonly status: string;
  readonly before: PresentationComparedPage | null;
  readonly after: PresentationComparedPage | null;
}

/** 不用画出来的页，一行字带过；连续没变的页合成一行。 */
export interface UnchangedPagesRow {
  readonly kind: 'note';
  readonly key: string;
  readonly text: string;
}

export type VersionComparisonRow = ComparedPageRow | UnchangedPagesRow;

export interface VersionComparisonDescription {
  readonly columns: Readonly<Record<VersionComparisonSide, string>>;
  /** 某一边没有这一页时，空位里的说明。 */
  readonly missing: Readonly<Record<VersionComparisonSide, string>>;
  readonly rows: readonly VersionComparisonRow[];
}

/**
 * 把两版的逐页对应关系说成界面上的文字。
 *
 * 右边总是当前版本。选中旧版时用户在考虑要不要恢复，所以增删页直接说恢复后的结果；
 * 选中当前版本时左边是上一版，只说这一版做了什么。两版页码不同的页必须写明是哪一版的页码。
 */
export function describeVersionComparison(
  comparison: PresentationVersionComparison,
  message: SlidesHistoryMessage,
  formatTime: (timestamp: number) => string,
): VersionComparisonDescription {
  const restoring = comparison.selected === 'before';
  const currentPage = (page: number, otherPage: number | null): string => message(
    restoring && page !== otherPage ? 'slides.history.compare.currentPage' : 'slides.history.compare.page',
    { page },
  );
  const beforePage = (page: number): string => message(
    restoring ? 'slides.history.compare.selectedPage' : 'slides.history.compare.previousPage',
    { page },
  );

  const describeRow = (row: Exclude<PresentationPageComparison, { kind: 'same' }>): VersionComparisonRow => {
    switch (row.kind) {
      case 'moved':
        return {
          kind: 'note',
          key: `moved-${row.afterPageNumber}`,
          text: message('slides.history.compare.moved', {
            subject: currentPage(row.afterPageNumber, row.beforePageNumber), page: row.beforePageNumber,
          }),
        };
      case 'changed': {
        const status = message(`slides.history.compare.changed.${row.scope}`);
        return {
          kind: 'pages',
          key: `changed-${row.after.pageNumber}`,
          page: currentPage(row.after.pageNumber, row.before.pageNumber),
          status: row.before.pageNumber === row.after.pageNumber
            ? status
            : message('slides.history.compare.changedFrom', { status, page: row.before.pageNumber }),
          before: row.before,
          after: row.after,
        };
      }
      case 'added':
        return {
          kind: 'pages',
          key: `added-${row.after.pageNumber}`,
          page: currentPage(row.after.pageNumber, null),
          status: message(restoring ? 'slides.history.compare.addedLater' : 'slides.history.compare.added'),
          before: null,
          after: row.after,
        };
      case 'removed':
        return {
          kind: 'pages',
          key: `removed-${row.before.pageNumber}`,
          page: beforePage(row.before.pageNumber),
          status: message(restoring ? 'slides.history.compare.removedLater' : 'slides.history.compare.removed'),
          before: row.before,
          after: null,
        };
    }
  };

  const rows: VersionComparisonRow[] = [];
  for (let index = 0; index < comparison.pages.length; index += 1) {
    const row = comparison.pages[index];
    if (row.kind !== 'same') {
      rows.push(describeRow(row));
      continue;
    }
    // 中间没有别的页时，后面没变的页两边页码一定同步递增，可以并成一段。
    let last = row;
    for (let next = comparison.pages[index + 1]; next?.kind === 'same'; next = comparison.pages[index + 1]) {
      last = next;
      index += 1;
    }
    const from = row.afterPageNumber;
    const to = last.afterPageNumber;
    const subject = from === to
      ? currentPage(from, row.beforePageNumber)
      : message(
          restoring && from !== row.beforePageNumber
            ? 'slides.history.compare.currentPages'
            : 'slides.history.compare.pages',
          { from, to },
        );
    rows.push({ kind: 'note', key: `same-${from}`, text: message('slides.history.compare.same', { subject }) });
  }

  return {
    columns: {
      before: message(restoring ? 'slides.history.compare.selected' : 'slides.history.compare.previous', {
        time: formatTime(comparison.before.createdAt),
      }),
      after: message('slides.history.compare.current'),
    },
    missing: {
      before: message(restoring ? 'slides.history.compare.missingSelected' : 'slides.history.compare.missingPrevious'),
      after: message('slides.history.compare.missingCurrent'),
    },
    rows,
  };
}

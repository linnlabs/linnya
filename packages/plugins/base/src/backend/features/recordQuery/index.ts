import { firstDueTime } from '../../../shared/features/rowWindow/filter';
import { compileRelativeDates } from './relativeDates';
import type { SemanticRecordQuery } from '@plugin/backend/semanticRecords';
import type { BaseView, BaseSort } from '../../../shared/definitions/view';
import type { BaseLayout } from '../baseDocument/layout';
import { checkSorts, viewFilter } from './viewConditions';

export function compileRecordQuery(
  layout: BaseLayout,
  containerId: string,
  sorts: readonly BaseSort[],
  filter?: BaseView['filter'],
  asOf = firstDueTime(filter) ?? Date.now()
): SemanticRecordQuery {
  const fields = new Map(layout.columns.map(c => [c.columnId, c]));
  checkSorts(fields, sorts);
  return {
    containerId,
    where: filter && compileRelativeDates(viewFilter(fields, filter), fields, asOf),
    sort: sorts.length
      ? {
          kind: 'fields',
          fields: sorts.map(s => ({ fieldId: s.columnId, direction: s.direction })),
        }
      : { kind: 'manual' },
  };
}

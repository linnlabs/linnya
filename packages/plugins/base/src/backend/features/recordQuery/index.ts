import { equalityTerms } from '../../../shared/features/rowWindow/filter';
import type { SemanticRecordQuery, SemanticRecordCondition } from '@plugin/backend/semanticRecords';
import type { BaseView, BaseSort } from '../../../shared/definitions/view';
import type { BaseLayout } from '../baseDocument/layout';

export function compileRecordQuery(
  layout: BaseLayout,
  containerId: string,
  sorts: readonly BaseSort[],
  filter?: BaseView['filter']
): SemanticRecordQuery {
  const fields = new Map(layout.columns.map(c => [c.columnId, c]));
  if (sorts.length > 1) throw new Error('记录端口目前只支持单列排序。');
  const sort = sorts[0];
  // 当前端口按原始标量排序；选项次序和时区不能用字符串顺序冒充。
  if (
    sort &&
    !['number', 'date', 'checkbox', 'text', 'url'].includes(fields.get(sort.columnId)?.type ?? '')
  )
    throw new Error('记录端口暂不支持此列排序。');
  const where: SemanticRecordCondition[] = equalityTerms(filter).map(term => {
    if (!fields.has(term.fieldId)) throw new Error(`未绑定的筛选字段 ${term.fieldId}`);
    return { kind: 'equals', ...term };
  });
  return {
    containerId,
    where,
    sort: sort
      ? { kind: 'field', fieldId: sort.columnId, direction: sort.direction }
      : { kind: 'manual' },
  };
}

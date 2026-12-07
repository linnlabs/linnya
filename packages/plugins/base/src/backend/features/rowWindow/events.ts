import type { SemanticRecordPort } from '@plugin/backend/semanticRecords';
import type { BaseTableChange } from '../../../shared/definitions/rowWindow';

export function subscribeTable(
  records: SemanticRecordPort,
  containerId: string,
  receive: (change: BaseTableChange) => void
) {
  // 关系可指向项目内另一表。只向当前页面透露目标状态可能变化，不传其他容器的行身份。
  return records.subscribe(null, event => {
    const own = event.containers.find(item => item.containerId === containerId);
    const relationTargetsChanged = event.containers.some(
      item => item.rowIds === null || item.containerId !== containerId
    );
    if (!own && !event.definitionChanged && !relationTargetsChanged) return;
    const rows = [];
    let whole = own?.rowIds === null;
    for (const rowId of own?.rowIds ?? []) {
      const row = records.read(rowId);
      // 回调读取的是已提交的当前状态，后续事务可能已经移走或回收该行。
      if (!row || row.inTrash || row.containerId !== containerId) {
        whole = true;
        break;
      }
      rows.push({ containerId, rowId, version: row.revision });
    }
    receive({
      rows: whole ? null : rows,
      definitionChanged: event.definitionChanged,
      relationTargetsChanged,
    });
  });
}

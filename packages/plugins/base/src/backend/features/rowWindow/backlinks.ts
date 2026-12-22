import { readWorkspaceDocumentIdentity } from '@plugin/backend/workspaceDocumentProjection';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { SemanticRecord } from '@plugin/backend/semanticRecords';
import type { BaseRowBacklink } from '../../../shared/definitions/rowWindow';
import type { BaseRecordAccess } from '../../adapters/baseHost';
import type { BaseColumn, BaseLayout } from '../baseDocument/layout';
import { taskBindings } from '../tasks/functions/resolveTaskBindings';
import { createCellText } from './cellText';
import { recordTitle, titleField, untitledRecordName } from './relationTitles';

interface SourceTable {
  readonly name: string;
  readonly columns: readonly BaseColumn[];
  readonly titleId: string | undefined;
  /** 任务表的状态列，普通表的第一个状态类型列；有它时行尾显示状态，否则显示标题后第一列。 */
  readonly status: BaseColumn | undefined;
  /**
   * 哪些关系列要提示“改后未动”。只有依据、产出这类“照着它做”的关系，目标改了才说明来源可能过时；
   * 任务表里前置、父任务等关系也指向别的行，目标改状态是常事，一律提示只会把真正要看的淹没。
   * 普通表没有角色可分，关系一般就是“引用了它”（章节引用设定），沿用原来的提示。
   */
  readonly staleFieldIds: ReadonlySet<string> | 'all';
}

/**
 * 行 ID 由外部传入，先核对归属。反查本身交给宿主裁剪当前项目可见的来源。
 * 每条来源行附一句摘要（任务表和有状态列的表是状态，其他表是标题后第一列），并在这张卡改过值之后
 * 来源行再没改过值时标出时刻：改了设定，哪些章节、关系还停在旧设定上，一眼能看出（见 staleFieldIds）。
 */
export function readBaseBacklinks(
  db: PluginSqliteDatabasePort,
  projectId: string,
  access: BaseRecordAccess,
  layoutFor: (id: string) => BaseLayout,
  table: string,
  rowId?: string
): BaseRowBacklink[] {
  const { records } = access;
  if (rowId !== undefined && records.read(rowId)?.containerId !== table)
    throw new Error('此记录不在本表中。');
  const links = records.readBacklinks(
    rowId === undefined ? { kind: 'document', id: table } : { kind: 'record', id: rowId }
  );
  // 按表文档反查时没有“这张卡”，不比较改动先后。
  const targetChangedAt = rowId === undefined ? undefined : records.readValuesChangedAt([rowId]).get(rowId);
  const sourceChangedAt =
    targetChangedAt === undefined ? new Map<string, number>() : records.readValuesChangedAt(links.map(link => link.id));
  const cells = createCellText(db, projectId, access);
  const tables = new Map<string, SourceTable | null>();
  function tableOf(containerId: string) {
    if (!tables.has(containerId)) {
      const node = readWorkspaceDocumentIdentity(db, containerId);
      const usable = node?.projectId === projectId && node.deletedAt === null && node.nodeType === 'base';
      const layout = usable ? layoutFor(containerId) : null;
      const tasks = layout && taskBindings(layout);
      tables.set(
        containerId,
        node && layout
          ? {
              name: node.name,
              columns: layout.columns,
              titleId: titleField(layout.columns),
              status: tasks ? tasks.status : layout.columns.find(c => c.type === 'status'),
              staleFieldIds: tasks
                ? new Set(
                    [tasks.roles.inputs, tasks.roles.outputs].flatMap(col => (col ? [col.columnId] : []))
                  )
                : 'all',
            }
          : null
      );
    }
    return tables.get(containerId) ?? null;
  }
  function sideOf(row: SemanticRecord, source: SourceTable, fieldId: string) {
    // 固定取同一列，不跳着找有值的列：同一组里每行说的是同一件事。
    const col =
      source.status ?? source.columns.find(c => c.columnId !== source.titleId && c.columnId !== fieldId);
    const value = col && row.values[col.columnId];
    if (!col || value === undefined) return undefined;
    const { text, fits } = cells.text(value, col);
    if (!fits || !text) return undefined;
    const option =
      col.type === 'status' || col.type === 'select'
        ? col.options?.find(item => item.id === value)
        : undefined;
    return { text, color: option?.color ?? null };
  }
  return links.map(link => {
    const row = records.read(link.id);
    if (!row || row.inTrash) return link;
    const source = tableOf(row.containerId);
    if (!source) return link;
    const changedAt = sourceChangedAt.get(row.id);
    const side = sideOf(row, source, link.fieldId);
    return {
      ...link,
      fieldLabel: source.columns.find(c => c.columnId === link.fieldId)?.label ?? '来源字段',
      source: {
        projectId,
        containerId: row.containerId,
        rowId: row.id,
        tableName: source.name,
        rowTitle: recordTitle(row, source.titleId) ?? untitledRecordName,
        ...(side ? { side } : {}),
        staleSince:
          targetChangedAt !== undefined &&
          changedAt !== undefined &&
          changedAt < targetChangedAt &&
          (source.staleFieldIds === 'all' || source.staleFieldIds.has(link.fieldId))
            ? targetChangedAt
            : null,
      },
    };
  });
}

import { toTaskOptions } from '@plugin/base/shared';
import type { BaseColumn, BaseLayout } from '../../../shared/features/baseDocument/layout';
import type { BaseView } from '../../../shared/definitions/view';
import { agentLockReason } from '../../../shared/features/agentAccess/columnAccess';
import { defaultColumnWidth } from '../grid';

/**
 * 隐藏列仍可在列菜单恢复，但不会进入窗口的单元格投影。
 * 宽度只认视图里存的（可见列，以及隐藏前记下的槽位）；没存的按类型和格式推导，不写回视图。
 */
export function gridColumns(layout: BaseLayout, visible: readonly BaseColumn[], view?: BaseView) {
  const widths = new Map<string, number | undefined>([
    ...(view?.columnSlots ?? []).map(c => [c.columnId, c.width] as const),
    ...(view?.visibleColumns ?? []).map(c => [c.columnId, c.width] as const),
  ]);
  const ids = new Set(visible.map(c => c.columnId));
  const project = (col: BaseColumn) => {
    const label = col.label ?? col.columnId;
    const storedWidth = widths.get(col.columnId);
    const agentLock = agentLockReason(col);
    return {
      id: col.columnId,
      label,
      type: col.type,
      width: storedWidth ?? defaultColumnWidth({ type: col.type, label, settings: col.settings }),
      ...(storedWidth === undefined ? {} : { storedWidth }),
      tagId: col.tagId,
      targetTagId: col.targetTagId,
      settings: col.settings,
      choiceDisplay: col.choiceDisplay,
      options: col.options ? toTaskOptions(col.options, col.unclaimableOptionIds) : col.options,
      generation: col.generation,
      ...(agentLock ? { agentLock } : {}),
      ...(col.unique ? { unique: col.unique } : {}),
      ...(col.taskRole ? { taskRole: col.taskRole } : {}),
      ...(col.acceptance ? { acceptance: col.acceptance } : {}),
      ...(col.unclaimableOptionIds ? { unclaimableOptionIds: col.unclaimableOptionIds } : {}),
    };
  };
  return {
    columns: visible.map(project),
    hiddenColumns: layout.columns.filter(c => !ids.has(c.columnId)).map(project),
  };
}

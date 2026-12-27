import { toTaskOptions } from '@plugin/base/shared';
import { agentLockReason } from '../../../../shared/features/agentAccess/columnAccess';
import type { BaseColumn } from '../../../../shared/features/baseDocument/layout';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { defaultColumnWidth } from './defaultColumnWidth';

/**
 * 布局里的一列换成网格列。页面打开布局、编辑列对话框接纳改型后的列都走这里，两处看到的列才一致。
 * 宽度只认视图里存的；没存的按类型和格式推导，不写回视图。
 */
export function gridColumnOf(col: BaseColumn, storedWidth: number | undefined): BaseGridColumn {
  const label = col.label ?? col.columnId;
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
    ...(col.ingestSource ? { ingestSource: col.ingestSource } : {}),
    ...(col.unique ? { unique: col.unique } : {}),
    ...(col.taskRole ? { taskRole: col.taskRole } : {}),
    ...(col.acceptance ? { acceptance: col.acceptance } : {}),
    ...(col.unclaimableOptionIds ? { unclaimableOptionIds: col.unclaimableOptionIds } : {}),
  };
}

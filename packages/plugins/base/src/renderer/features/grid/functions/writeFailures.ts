import type { BaseUniqueConflict } from '@plugin/base/shared';
import {
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';

export interface GridWriteFailureLike {
  readonly code?: string;
  readonly message: string;
  readonly conflict?: BaseUniqueConflict;
}

/**
 * 界面展示记录写入失败的统一入口。唯一冲突按占用记录标题写本地化说明，其余说明沿用既有文案；
 * 后端原文仍供命令行使用，界面不解析其中的记录 ID。
 */
export function formatGridWriteFailure(
  translate: GridTranslateFn,
  failure: GridWriteFailureLike
): string {
  if (failure.code === 'unique_conflict' && failure.conflict) {
    return formatGridMessage(translate, 'base.grid.edit.uniqueConflict', {
      title:
        failure.conflict.title ??
        formatGridMessage(translate, 'base.grid.edit.untitledRecord'),
    });
  }
  return resolveGridText(translate, failure.message);
}

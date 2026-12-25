import type { BaseColumnIngestSource } from '@plugin/base/shared';
import { formatGridMessage, type GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';

/** 列是否正受自动录入来源的修改锁定保护（草稿不锁列；启用或暂停接收且开启锁定时为 true）。 */
export function isSourceLockedColumn(column: Pick<BaseGridColumn, 'ingestSource'>): boolean {
  return column.ingestSource?.active === true;
}

/** 界面展示的来源名称：优先使用来源显示名，缺省回退来源 ID。 */
export function columnIngestSourceName(
  source: Pick<BaseColumnIngestSource, 'sourceId' | 'sourceLabel'>
): string {
  return source.sourceLabel ?? source.sourceId;
}

/** 表头锁图标悬停与键盘提示文案，清楚说明来源与锁定状态。 */
export function formatHeaderSourceLockTooltip(
  translate: GridTranslateFn,
  source: Pick<BaseColumnIngestSource, 'sourceId' | 'sourceLabel'>
): string {
  return formatGridMessage(translate, 'base.grid.column.source.headerLockedTooltip', {
    source: columnIngestSourceName(source),
  });
}

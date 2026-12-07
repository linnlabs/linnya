export type GridTranslateFn = (message: string) => string;

/**
 * 网格自持的文案键与中英文默认值；主线可将本表键名统一登记进共享 localization/messages.ts。
 * 宿主未登记新键前，运行时自动回落到本表中文默认值；登记后 `translate(key)` 优先按当前语言返回。
 */
export const GRID_MESSAGES_ZH = {
  'base.grid.action.cancel': '取消',
  'base.grid.action.close': '关闭',
  'base.grid.action.clearIssues': '清除标注',
  'base.grid.action.confirm': '确认',
  'base.grid.action.undo': '撤回',
  'base.grid.copy.progress': '正在准备复制内容：{loaded} / {total} 行',
  'base.grid.copy.tooManyRows':
    '单次复制上限为 {maxRows} 行，当前选中 {rowCount} 行，请缩小选区或改用导出。',
  'base.grid.copy.tooManyCells':
    '单次复制上限为 {maxCells} 个单元格，当前选中 {cellCount} 个，请缩小选区或改用导出。',
  'base.grid.copy.clipboardUnavailable': '当前环境不支持写入剪贴板',
  'base.grid.copy.failed': '复制失败，请重试。',
  'base.grid.copy.writeFailed': '写入剪贴板失败。',
  'base.grid.batch.emptyClipboard': '剪贴板里没有可粘贴的单元格内容。',
  'base.grid.batch.tooManyRows':
    '单次批量写入上限为 {maxRows} 行，当前为 {rowCount} 行，未写入任何单元格，请缩小范围或改用导入。',
  'base.grid.batch.rowOutOfBounds': '第 {row} 行超出当前视图可见行数（共 {total} 行）',
  'base.grid.batch.colOutOfBounds': '第 {col} 列超出当前视图可见列数（共 {total} 列）',
  'base.grid.batch.rowUnavailable': '第 {row} 行未加载或已离开当前视图',
  'base.grid.batch.readonlyColumn': '列“{column}”为只读，无法写入',
  'base.grid.batch.invalidCell': '{column}：{reason}',
  'base.grid.batch.summaryRejected': '整批未写入：发现 {count} 处问题（首处：{first}）',
  'base.grid.batch.writeUnavailable': '当前视图未接入批量写入能力，未写入任何单元格。',
  'base.grid.batch.writeFailed': '批量写入失败，未写入任何单元格。',
  'base.grid.column.resizeAria': '调整列宽：{column}',
  'base.grid.column.hideAria': '隐藏列：{column}',
  'base.grid.column.reorderNotFound': '找不到要调整顺序的列。',
  'base.grid.column.titlePinnedReorder': '标题列固定在首列，不能调整顺序。',
  'base.grid.column.titlePinnedBefore': '标题列始终保持在第一列，不能把其他列拖到它前面。',
  'base.grid.column.hideNotFound': '找不到要隐藏的列。',
  'base.grid.column.titleCannotHide': '标题列不能隐藏。',
  'base.grid.column.keepAtLeastOne': '表格至少需要保留一列。',
  'base.grid.column.resizeUnavailable': '当前视图未接入列宽保存能力。',
  'base.grid.column.reorderUnavailable': '当前视图未接入列顺序保存能力。',
  'base.grid.column.hideUnavailable': '当前视图未接入隐藏列保存能力。',
  'base.grid.row.insertBelowAria': '在当前行下方新增一行',
  'base.grid.row.deleteCurrentAria': '删除当前行',
  'base.grid.row.deleteSelectedAria': '删除选中的 {count} 行',
  'base.grid.row.dragHandleTitle': '拖动调整行顺序',
  'base.grid.row.reorderBlockedSorted':
    '当前视图已设置排序，不能拖动调整手动顺序；请先清除排序后再拖动行。',
  'base.grid.row.dragOutOfBounds': '拖动目标超出当前视图行数范围。',
  'base.grid.row.dragTooMany': '单次最多拖动 {maxRows} 行，当前选中 {count} 行，请缩小选区。',
  'base.grid.row.insertUnavailable': '当前视图未接入新增行能力。',
  'base.grid.row.deleteUnavailable': '当前视图未接入删除行能力。',
  'base.grid.row.deleteTooMany': '单次最多删除 {maxRows} 行，当前选中 {count} 行，请缩小选区。',
  'base.grid.row.deleteResolveFailed': '未能读取全部选中行的稳定身份，未删除任何行。',
  'base.grid.row.reorderUnavailable': '当前视图未接入手动排序保存能力。',
  'base.grid.row.reorderResolveFailed': '未能读取待移动行的稳定身份，未调整顺序。',
  'base.grid.conflict.titleUpdated': '版本冲突：单元格已被其他人更新',
  'base.grid.conflict.titleMissing': '版本冲突：该行已不存在',
  'base.grid.conflict.latestLabel': '对方最新值',
  'base.grid.conflict.draftLabel': '我的草稿',
  'base.grid.conflict.emptyValue': '（空）',
  'base.grid.conflict.useMine': '用我的',
  'base.grid.conflict.useLatest': '用最新的',
  'base.grid.edit.submitFailed': '提交失败：{reason}，可重试。',
  'base.grid.edit.submitUnknownError': '提交失败，连接可能已断开，可重试。',
  'base.grid.edit.submitTimeout': '提交超时，连接可能已断开，可重试或取消。',
  'base.grid.edit.conflictReadFailed': '检测到版本冲突，但读取最新值失败：{reason}，可重试。',
  'base.grid.edit.conflictReadTimeout': '检测到版本冲突，但读取最新值超时，请稍后重试。',
} as const;

export type GridMessageKey = keyof typeof GRID_MESSAGES_ZH;

export const GRID_MESSAGES_EN: Readonly<Record<GridMessageKey, string>> = {
  'base.grid.action.cancel': 'Cancel',
  'base.grid.action.close': 'Close',
  'base.grid.action.clearIssues': 'Clear highlights',
  'base.grid.action.confirm': 'Confirm',
  'base.grid.action.undo': 'Undo',
  'base.grid.copy.progress': 'Preparing copy: {loaded} / {total} rows',
  'base.grid.copy.tooManyRows':
    'Copy limit is {maxRows} rows ({rowCount} selected). Narrow the selection or use export.',
  'base.grid.copy.tooManyCells':
    'Copy limit is {maxCells} cells ({cellCount} selected). Narrow the selection or use export.',
  'base.grid.copy.clipboardUnavailable': 'Clipboard write is not available in this environment',
  'base.grid.copy.failed': 'Copy failed. Please try again.',
  'base.grid.copy.writeFailed': 'Failed to write to clipboard.',
  'base.grid.batch.emptyClipboard': 'Clipboard has no cell content to paste.',
  'base.grid.batch.tooManyRows':
    'Batch write limit is {maxRows} rows ({rowCount} requested). Nothing was written; narrow the range or use import.',
  'base.grid.batch.rowOutOfBounds': 'Row {row} exceeds visible row count ({total})',
  'base.grid.batch.colOutOfBounds': 'Column {col} exceeds visible column count ({total})',
  'base.grid.batch.rowUnavailable': 'Row {row} is not loaded or left the current view',
  'base.grid.batch.readonlyColumn': 'Column “{column}” is read-only',
  'base.grid.batch.invalidCell': '{column}: {reason}',
  'base.grid.batch.summaryRejected': 'Nothing written: {count} issue(s) found (first: {first})',
  'base.grid.batch.writeUnavailable': 'Batch cell write is not available in this view.',
  'base.grid.batch.writeFailed': 'Batch write failed. Nothing was written.',
  'base.grid.column.resizeAria': 'Resize column: {column}',
  'base.grid.column.hideAria': 'Hide column: {column}',
  'base.grid.column.reorderNotFound': 'Column to reorder was not found.',
  'base.grid.column.titlePinnedReorder': 'The title column stays first and cannot be moved.',
  'base.grid.column.titlePinnedBefore':
    'The title column stays first; other columns cannot be moved before it.',
  'base.grid.column.hideNotFound': 'Column to hide was not found.',
  'base.grid.column.titleCannotHide': 'The title column cannot be hidden.',
  'base.grid.column.keepAtLeastOne': 'At least one column must remain visible.',
  'base.grid.column.resizeUnavailable': 'Saving column width is not available in this view.',
  'base.grid.column.reorderUnavailable': 'Saving column order is not available in this view.',
  'base.grid.column.hideUnavailable': 'Hiding columns is not available in this view.',
  'base.grid.row.insertBelowAria': 'Insert row below current row',
  'base.grid.row.deleteCurrentAria': 'Delete current row',
  'base.grid.row.deleteSelectedAria': 'Delete {count} selected rows',
  'base.grid.row.dragHandleTitle': 'Drag to reorder row',
  'base.grid.row.reorderBlockedSorted':
    'Manual row dragging is disabled while sorting is active. Clear sorting first.',
  'base.grid.row.dragOutOfBounds': 'Drop target is outside the current visible rows.',
  'base.grid.row.dragTooMany':
    'At most {maxRows} rows can be dragged at once ({count} selected). Narrow the selection.',
  'base.grid.row.insertUnavailable': 'Adding rows is not available in this view.',
  'base.grid.row.deleteUnavailable': 'Deleting rows is not available in this view.',
  'base.grid.row.deleteTooMany':
    'At most {maxRows} rows can be deleted at once ({count} selected). Narrow the selection.',
  'base.grid.row.deleteResolveFailed':
    'Could not resolve all selected row identities. No rows were deleted.',
  'base.grid.row.reorderUnavailable': 'Manual row reordering is not available in this view.',
  'base.grid.row.reorderResolveFailed':
    'Could not resolve row identities to move. Order was not changed.',
  'base.grid.conflict.titleUpdated': 'Version conflict: this cell was updated elsewhere',
  'base.grid.conflict.titleMissing': 'Version conflict: this row no longer exists',
  'base.grid.conflict.latestLabel': 'Latest remote value',
  'base.grid.conflict.draftLabel': 'Your draft',
  'base.grid.conflict.emptyValue': '(Empty)',
  'base.grid.conflict.useMine': 'Use mine',
  'base.grid.conflict.useLatest': 'Use latest',
  'base.grid.edit.submitFailed': 'Submit failed: {reason}. You can retry.',
  'base.grid.edit.submitUnknownError': 'Submit failed. Connection may have been lost; please retry.',
  'base.grid.edit.submitTimeout': 'Submit timed out. Connection may have been lost; retry or cancel.',
  'base.grid.edit.conflictReadFailed':
    'Version conflict detected, but loading the latest value failed: {reason}. You can retry.',
  'base.grid.edit.conflictReadTimeout':
    'Version conflict detected, but loading the latest value timed out. Please retry.',
};

export function isGridMessageKey(value: string): value is GridMessageKey {
  return Object.prototype.hasOwnProperty.call(GRID_MESSAGES_ZH, value);
}

export function interpolateGridMessage(
  template: string,
  params?: Readonly<Record<string, string | number>>
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  );
}

/**
 * 优先走宿主传入的 `translate(key)`；若宿主文案表尚未登记该键（原样返回 key），
 * 则回退到网格内置中文默认值，再完成占位符插值。
 */
export function formatGridMessage(
  translate: GridTranslateFn,
  key: GridMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  const fromHost = translate(key);
  const template = fromHost && fromHost !== key ? fromHost : GRID_MESSAGES_ZH[key];
  return interpolateGridMessage(template, params);
}

/**
 * 兼容解析“插件文案键”与“后端直接返回的自然语言错误”，确保两者都能正确展示。
 */
export function resolveGridText(
  translate: GridTranslateFn,
  message: string,
  params?: Readonly<Record<string, string | number>>
): string {
  const fromHost = translate(message);
  if (fromHost && fromHost !== message) {
    return interpolateGridMessage(fromHost, params);
  }
  if (isGridMessageKey(message)) {
    return interpolateGridMessage(GRID_MESSAGES_ZH[message], params);
  }
  return interpolateGridMessage(message, params);
}

export function defaultGridMessageTranslate(message: string): string {
  return isGridMessageKey(message) ? GRID_MESSAGES_ZH[message] : message;
}

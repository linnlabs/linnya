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
  'base.view.invalid.filter': '字段「{field}」的筛选已失效，当前结果已跳过此条件。',
  'base.view.invalid.sort': '字段「{field}」的排序已失效，当前结果已跳过此排序。',
  'base.view.invalid.group': '字段「{field}」的分组已失效，当前结果已跳过此分组。',
  'base.grid.column.menuAria': '列菜单：{column}',
  'base.grid.column.restoreHiddenAria': '恢复隐藏列（{count}）',
  'base.grid.column.restoreHiddenTitle': '恢复隐藏列',
  'base.grid.column.menu.rename': '重命名列',
  'base.grid.column.menu.editOptions': '编辑选项',
  'base.grid.column.menu.changeType': '更改列类型',
  'base.grid.column.menu.hide': '隐藏此列',
  'base.grid.column.menu.delete': '删除列',
  'base.grid.column.operationsUnavailable': '当前视图未接入列管理能力。',
  'base.grid.column.renameTitle': '重命名列',
  'base.grid.column.renamePlaceholder': '输入新的列名称',
  'base.grid.column.renameEmpty': '列名称不能为空。',
  'base.grid.column.renameConfirmSimilar': '仍要使用此名称',
  'base.grid.column.deleteTitle': '删除列“{column}”',
  'base.grid.column.deleteMessage': '删除后将从关联视图移除此列，依赖该列的筛选、排序或分组会失效；提交后可立即撤回。',
  'base.grid.column.deleteConfirm': '确认删除',
  'base.grid.column.optionsTitle': '编辑选项：{column}',
  'base.grid.column.optionsAdd': '新增选项',
  'base.grid.column.optionsNamePlaceholder': '选项名称',
  'base.grid.column.optionsCategoryPlaceholder': '无类别',
  'base.grid.column.optionsColorPlaceholder': '默认颜色',
  'base.grid.column.optionsMoveUpAria': '上移选项',
  'base.grid.column.optionsMoveDownAria': '下移选项',
  'base.grid.column.optionsRemoveAria': '删除选项',
  'base.grid.column.optionsEmpty': '请至少保留一个非空选项，或清空全部选项前确认。',
  'base.grid.column.optionsBlankName': '第 {index} 个选项名称不能为空。',
  'base.grid.column.optionsDuplicateName': '选项名称“{name}”重复。',
  'base.grid.column.optionsSave': '保存选项',
  'base.grid.column.changeTypeTitle': '更改列类型：{column}',
  'base.grid.column.changeTypeTargetLabel': '目标类型',
  'base.grid.column.changeTypePreviewLoading': '正在预览改型影响…',
  'base.grid.column.changeTypeSameType': '请选择与当前不同的目标列类型。',
  'base.grid.column.changeTypeSummary': '预计影响 {affected} 个单元格，其中 {cleared} 个将被清空。',
  'base.grid.column.changeTypeNoLoss': '预计影响 {affected} 个单元格，不会清空现有数据。',
  'base.grid.column.changeTypeSamplesTitle': '变更样例',
  'base.grid.column.changeTypeSampleCleared': '（将清空）',
  'base.grid.column.changeTypeStale': '表布局或字段定义已变化，已重新获取最新预览，请核对后再确认。',
  'base.grid.column.changeTypeRefreshPreview': '重新预览',
  'base.grid.column.changeTypeConfirm': '确认更改类型',
  'base.grid.column.undoPrompt': '已更新列“{column}”，可撤回本次修改。',
  'base.grid.column.undoDone': '已撤回列变更。',
  'base.grid.columnType.text': '文本',
  'base.grid.columnType.number': '数字',
  'base.grid.columnType.date': '日期',
  'base.grid.columnType.datetime': '日期时间',
  'base.grid.columnType.checkbox': '复选框',
  'base.grid.columnType.select': '单选',
  'base.grid.columnType.multi_select': '多选',
  'base.grid.columnType.url': '网址',
  'base.grid.columnType.status': '状态',
  'base.grid.columnType.relation': '关联',
  'base.grid.columnType.image': '图片',
  'base.grid.columnType.assignee': '负责人',
  'base.grid.columnType.recurrence': '周期',
  'base.grid.optionCategory.none': '无类别',
  'base.grid.optionCategory.todo': '待办',
  'base.grid.optionCategory.doing': '进行中',
  'base.grid.optionCategory.review': '待确认',
  'base.grid.optionCategory.done': '已完成',
  'base.grid.optionCategory.canceled': '已取消',
  'base.grid.optionColor.none': '默认颜色',
  'base.grid.optionColor.gray': '灰色',
  'base.grid.optionColor.brown': '棕色',
  'base.grid.optionColor.orange': '橙色',
  'base.grid.optionColor.yellow': '黄色',
  'base.grid.optionColor.green': '绿色',
  'base.grid.optionColor.blue': '蓝色',
  'base.grid.optionColor.purple': '紫色',
  'base.grid.optionColor.pink': '粉色',
  'base.grid.optionColor.red': '红色',
  'base.grid.optionColor.indigo': '靛蓝',
  'base.grid.optionColor.teal': '青色',
  'base.grid.optionColor.mint': '薄荷绿',
  'base.grid.optionColor.slate': '石板灰',
  'base.grid.optionColor.lime': '青柠',
  'base.grid.optionColor.crimson': '深红',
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
  'base.view.invalid.filter': 'The filter on “{field}” is unavailable and has been skipped.',
  'base.view.invalid.sort': 'The sort on “{field}” is unavailable and has been skipped.',
  'base.view.invalid.group': 'The grouping on “{field}” is unavailable and has been skipped.',
  'base.grid.column.menuAria': 'Column menu: {column}',
  'base.grid.column.restoreHiddenAria': 'Restore hidden columns ({count})',
  'base.grid.column.restoreHiddenTitle': 'Restore hidden columns',
  'base.grid.column.menu.rename': 'Rename column',
  'base.grid.column.menu.editOptions': 'Edit options',
  'base.grid.column.menu.changeType': 'Change type',
  'base.grid.column.menu.hide': 'Hide column',
  'base.grid.column.menu.delete': 'Delete column',
  'base.grid.column.operationsUnavailable': 'Column management is not available in this view.',
  'base.grid.column.renameTitle': 'Rename column',
  'base.grid.column.renamePlaceholder': 'Enter new column name',
  'base.grid.column.renameEmpty': 'Column name cannot be empty.',
  'base.grid.column.renameConfirmSimilar': 'Use this name anyway',
  'base.grid.column.deleteTitle': 'Delete column “{column}”',
  'base.grid.column.deleteMessage':
    'Deleting this column removes it from views and invalidates filters, sorts, or groups using it. You can undo right after.',
  'base.grid.column.deleteConfirm': 'Delete',
  'base.grid.column.optionsTitle': 'Edit options: {column}',
  'base.grid.column.optionsAdd': 'Add option',
  'base.grid.column.optionsNamePlaceholder': 'Option name',
  'base.grid.column.optionsCategoryPlaceholder': 'No category',
  'base.grid.column.optionsColorPlaceholder': 'Default color',
  'base.grid.column.optionsMoveUpAria': 'Move option up',
  'base.grid.column.optionsMoveDownAria': 'Move option down',
  'base.grid.column.optionsRemoveAria': 'Remove option',
  'base.grid.column.optionsEmpty': 'Add at least one non-empty option.',
  'base.grid.column.optionsBlankName': 'Option #{index} name cannot be empty.',
  'base.grid.column.optionsDuplicateName': 'Option name “{name}” is duplicated.',
  'base.grid.column.optionsSave': 'Save options',
  'base.grid.column.changeTypeTitle': 'Change column type: {column}',
  'base.grid.column.changeTypeTargetLabel': 'Target type',
  'base.grid.column.changeTypePreviewLoading': 'Previewing type change impact…',
  'base.grid.column.changeTypeSameType': 'Choose a different target column type.',
  'base.grid.column.changeTypeSummary':
    '{affected} cell(s) affected, {cleared} will be cleared.',
  'base.grid.column.changeTypeNoLoss': '{affected} cell(s) affected, none will be cleared.',
  'base.grid.column.changeTypeSamplesTitle': 'Sample changes',
  'base.grid.column.changeTypeSampleCleared': '(Cleared)',
  'base.grid.column.changeTypeStale':
    'The table layout or field changed. The preview has been refreshed; review and confirm again.',
  'base.grid.column.changeTypeRefreshPreview': 'Refresh preview',
  'base.grid.column.changeTypeConfirm': 'Confirm type change',
  'base.grid.column.undoPrompt': 'Updated column “{column}”. You can undo this change.',
  'base.grid.column.undoDone': 'Column change undone.',
  'base.grid.columnType.text': 'Text',
  'base.grid.columnType.number': 'Number',
  'base.grid.columnType.date': 'Date',
  'base.grid.columnType.datetime': 'Date & time',
  'base.grid.columnType.checkbox': 'Checkbox',
  'base.grid.columnType.select': 'Select',
  'base.grid.columnType.multi_select': 'Multi-select',
  'base.grid.columnType.url': 'URL',
  'base.grid.columnType.status': 'Status',
  'base.grid.columnType.relation': 'Relation',
  'base.grid.columnType.image': 'Image',
  'base.grid.columnType.assignee': 'Assignee',
  'base.grid.columnType.recurrence': 'Recurrence',
  'base.grid.optionCategory.none': 'No category',
  'base.grid.optionCategory.todo': 'To do',
  'base.grid.optionCategory.doing': 'In progress',
  'base.grid.optionCategory.review': 'In review',
  'base.grid.optionCategory.done': 'Done',
  'base.grid.optionCategory.canceled': 'Canceled',
  'base.grid.optionColor.none': 'Default color',
  'base.grid.optionColor.gray': 'Gray',
  'base.grid.optionColor.brown': 'Brown',
  'base.grid.optionColor.orange': 'Orange',
  'base.grid.optionColor.yellow': 'Yellow',
  'base.grid.optionColor.green': 'Green',
  'base.grid.optionColor.blue': 'Blue',
  'base.grid.optionColor.purple': 'Purple',
  'base.grid.optionColor.pink': 'Pink',
  'base.grid.optionColor.red': 'Red',
  'base.grid.optionColor.indigo': 'Indigo',
  'base.grid.optionColor.teal': 'Teal',
  'base.grid.optionColor.mint': 'Mint',
  'base.grid.optionColor.slate': 'Slate',
  'base.grid.optionColor.lime': 'Lime',
  'base.grid.optionColor.crimson': 'Crimson',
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

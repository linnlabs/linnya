/**
 * 成批写入与行操作的文案：粘贴、填充、追加行、批量修改，以及插入、删除、拖动行的提示。
 * 由 gridMessages 并入网格文案表，调用方仍按 GridMessageKey 取用；这里只放文字，不放取用逻辑。
 */
export const ROW_WRITE_MESSAGES_ZH = {
  'base.grid.batch.emptyClipboard': '剪贴板中没有可粘贴的单元格内容。',
  'base.grid.batch.tooManyRows':
    '单次最多修改 {maxRows} 条记录，本次有 {rowCount} 条，未保存任何更改。请缩小范围或导入。',
  'base.grid.batch.rowOutOfBounds': '当前视图只有 {total} 条记录，没有第 {row} 条。',
  'base.grid.batch.colOutOfBounds': '第 {col} 列超出当前视图可见列数（共 {total} 列）。',
  'base.grid.batch.rowUnavailable': '第 {row} 条记录尚未加载，或已离开当前视图。',
  'base.grid.batch.readonlyColumn': '列“{column}”为只读，无法写入',
  'base.grid.batch.invalidCell': '{column}：{reason}',
  'base.grid.batch.summaryRejected': '整批未写入：发现 {count} 处问题（首处：{first}）',
  'base.grid.batch.claimedTaskRejected':
    '整批未写入：标出的任务正由对话进行中，请先逐条改它们的状态',
  'base.grid.batch.atomicRollbackRejected': '整批未写入：{reason}',
  'base.grid.batch.writeUnavailable': '当前不支持批量修改单元格。',
  'base.grid.batch.writeFailed': '批量写入失败，未写入任何单元格。',
  'base.grid.batch.appendConfirmTitle': '记录新建与粘贴',
  'base.grid.batch.appendConfirmMessage': '表格末尾的剩余位置不足，继续粘贴需新建 {count} 条记录。',
  'base.grid.batch.appendSortFilterNotice':
    '当前视图已启用排序或筛选，新记录可能出现在其他位置或被筛选隐藏。',
  'base.grid.batch.appendConfirmAction': '新建 {count} 条记录并粘贴',
  'base.grid.batch.appendAddRowFailed': '第 {index} 条记录新建失败：{reason}。本次粘贴已取消。',
  'base.grid.row.addAtBottom': '新建记录',
  'base.grid.row.reorderBlockedSorted': '当前视图已应用排序。请清除排序后再拖动记录。',
  'base.grid.row.dragOutOfBounds': '请将记录拖至当前视图内。',
  'base.grid.row.dragWithinGroup': '请在同一组内拖动记录以调整顺序。',
  'base.grid.row.dragTooMany': '单次最多拖动 {maxRows} 条记录，已选 {count} 条。请缩小选区。',
  'base.grid.row.insertUnavailable': '当前无法新建记录。',
  'base.grid.row.deleteUnavailable': '当前无法将记录移入回收站。',
  'base.grid.row.deleteTooMany':
    '单次最多将 {maxRows} 条记录移入回收站，已选 {count} 条。请缩小选区。',
  'base.grid.row.deleteResolveFailed': '部分选中记录无法读取，未将任何记录移入回收站。',
  'base.grid.row.reorderUnavailable': '当前不支持拖动记录以调整顺序。',
  'base.grid.row.reorderResolveFailed': '无法读取待移动的记录，原顺序已保留。',
  'base.grid.row.expandDetailAria': '打开详情（⌘E）',
  'base.grid.row.numberColumnAria': '记录编号',
  'base.grid.row.handleMenuAria': '可拖动记录调整顺序，也可点击打开操作菜单。',
  'base.grid.row.selectAria': '选择此记录',
  'base.grid.row.selectAllAria': '全选当前视图',
  'base.grid.row.deselectAllAria': '取消全选',
  'base.grid.batch.barAria': '已选记录的批量操作',
  'base.grid.batch.selectedCount': '已选 {count} 条',
  'base.grid.batch.copy': '复制',
  'base.grid.batch.edit': '修改…',
  'base.grid.batch.delete': '移入回收站',
  'base.grid.batch.clearAria': '取消选择',
  'base.grid.batch.rangeTooLarge': '按住 Shift 单次最多选择 {maxRows} 条记录。请缩小范围。',
  'base.grid.batch.copyTooMany': '单次最多复制 {maxRows} 条记录，已选 {count} 条。',
  'base.grid.row.menuAria': '记录操作菜单',
  'base.grid.row.menuOpenDetail': '打开详情',
  'base.grid.row.menuDuplicate': '复制记录',
  'base.grid.row.menuInsertBelow': '在下方新建记录',
  'base.grid.row.menuReorder': '拖动调整顺序',
  'base.grid.row.menuMoveToTrash': '移入回收站',
  'base.grid.row.menuMoveSelectedToTrash': '移入回收站（{count} 条）',
  'base.grid.row.duplicateUnavailable': '当前无法复制记录。',
  'base.grid.row.deleteBatchUnavailable': '当前不支持批量将记录移入回收站。',
  'base.grid.row.reorderBatchUnavailable': '当前不支持同时拖动多条记录。',
  'base.grid.row.restorePrompt': '已将 {count} 条记录移入回收站',
  'base.grid.row.restoreAction': '撤销',
  'base.grid.row.restoreUnavailable': '当前无法从回收站恢复记录。',
  'base.grid.row.restoreBatchUnavailable': '当前不支持批量恢复记录。',
  'base.grid.row.restoreBatchConflict': '部分记录已被修改或离开回收站，{count} 条记录均未恢复。',
  'base.grid.batch.editTitle': '记录批量修改（{count} 条）',
  'base.grid.batch.editColumnLabel': '目标列',
  'base.grid.batch.editValueLabel': '新值',
  'base.grid.batch.editClearToggle': '清空此列',
  'base.grid.batch.editTextPlaceholder': '输入文字…',
  'base.grid.batch.editNumberPlaceholder': '输入数值…',
  'base.grid.batch.editInvalidNumber': '请输入有效的数字',
  'base.grid.batch.editCheckboxChecked': '已勾选',
  'base.grid.batch.editCheckboxUnchecked': '未勾选',
  'base.grid.batch.editSelectPlaceholder': '选择选项…',
  'base.grid.batch.editNoOptions': '此列尚未配置选项。',
  'base.grid.batch.editAssigneePlaceholder': '选择负责人…',
  'base.grid.batch.editLoadingAssignees': '正在加载负责人…',
  'base.grid.batch.editChunkNotice':
    '已选 {count} 条记录，每批最多修改 {limit} 条。将分 {chunks} 批保存。',
  'base.grid.batch.editSubmitting': '正在修改…',
  'base.grid.batch.editConfirm': '应用到 {count} 条记录',
  'base.grid.batch.editUnavailable': '当前不支持批量修改记录。',
  'base.grid.batch.editTooMany': '单次最多修改 {maxRows} 条记录，已选 {count} 条。',
  'base.grid.batch.editConflictRow': '记录「{row}」已被其他操作改动，整批未写入。',
  'base.grid.batch.editConflictGeneric': '部分记录已被其他操作改动，整批未写入。',
  'base.grid.batch.editPartialConflictRow':
    '前 {committed} 条记录已更新。记录「{row}」已被修改，第 {chunk} 批已停止。',
  'base.grid.batch.editTaskStatusRequired':
    '当前不支持批量修改任务状态。请逐条改状态，或使用任务菜单中的「通过」「退回」「放回待办」「取消任务」。',
} as const;

export const ROW_WRITE_MESSAGES_EN: Readonly<Record<keyof typeof ROW_WRITE_MESSAGES_ZH, string>> = {
  'base.grid.batch.emptyClipboard': 'The clipboard contains no cell data to paste.',
  'base.grid.batch.tooManyRows':
    'You can update up to {maxRows} records at once. This update includes {rowCount}, so nothing was saved. Select fewer records or use import.',
  'base.grid.batch.rowOutOfBounds':
    'This view contains {total} records. Record {row} is outside that range.',
  'base.grid.batch.colOutOfBounds':
    'This view has {total} visible columns. Column {col} is outside that range.',
  'base.grid.batch.rowUnavailable':
    'Record {row} has not loaded or is no longer in the current view.',
  'base.grid.batch.readonlyColumn': 'Column “{column}” is read-only',
  'base.grid.batch.invalidCell': '{column}: {reason}',
  'base.grid.batch.summaryRejected': 'Nothing written: {count} issue(s) found (first: {first})',
  'base.grid.batch.claimedTaskRejected':
    'Nothing was written. The highlighted tasks are in progress in a conversation; change their status one by one first.',
  'base.grid.batch.atomicRollbackRejected': 'Nothing was written: {reason}',
  'base.grid.batch.writeUnavailable': 'Bulk editing of cells is unavailable here.',
  'base.grid.batch.writeFailed': 'Batch write failed. Nothing was written.',
  'base.grid.batch.appendConfirmTitle': 'Record creation and paste',
  'base.grid.batch.appendConfirmMessage':
    'The end of the table has insufficient space. Pasting requires {count} new records.',
  'base.grid.batch.appendSortFilterNotice':
    'Sorting or filtering is active. New records may appear at a different position or be hidden by the filter.',
  'base.grid.batch.appendConfirmAction': 'Create {count} records and paste',
  'base.grid.batch.appendAddRowFailed':
    'Record {index} could not be created: {reason}. The paste operation was canceled.',
  'base.grid.row.addAtBottom': 'New record',
  'base.grid.row.reorderBlockedSorted':
    'The view is sorted. Clear sorting before dragging records to reorder them.',
  'base.grid.row.dragOutOfBounds': 'Drop the records within this view.',
  'base.grid.row.dragWithinGroup': 'Drag records within the same group to change their order.',
  'base.grid.row.dragTooMany':
    'You can move up to {maxRows} records at once. {count} selected. Narrow your selection.',
  'base.grid.row.insertUnavailable': 'Record creation is unavailable here.',
  'base.grid.row.deleteUnavailable': 'Records cannot be moved to the trash here.',
  'base.grid.row.deleteTooMany':
    'You can move up to {maxRows} records to trash at once. {count} selected. Narrow your selection.',
  'base.grid.row.deleteResolveFailed':
    'Some selected records could not be loaded. No records were moved to the trash.',
  'base.grid.row.reorderUnavailable': 'Drag reordering of records is unavailable here.',
  'base.grid.row.reorderResolveFailed':
    'The records to be moved could not be loaded. Their original order was preserved.',
  'base.grid.row.expandDetailAria': 'Open details (⌘E)',
  'base.grid.row.numberColumnAria': 'Record number',
  'base.grid.row.handleMenuAria':
    'Dragging reorders the record. Clicking opens the record actions menu.',
  'base.grid.row.selectAria': 'Select this record',
  'base.grid.row.selectAllAria': 'Select all records in this view',
  'base.grid.row.deselectAllAria': 'Clear selection',
  'base.grid.batch.barAria': 'Batch actions for selected records',
  'base.grid.batch.selectedCount': '{count} selected',
  'base.grid.batch.copy': 'Copy',
  'base.grid.batch.edit': 'Edit…',
  'base.grid.batch.delete': 'Move to trash',
  'base.grid.batch.clearAria': 'Clear selection',
  'base.grid.batch.rangeTooLarge':
    'You can select a range of up to {maxRows} records with Shift. Narrow your selection.',
  'base.grid.batch.copyTooMany': 'You can copy up to {maxRows} records at once. {count} selected.',
  'base.grid.row.menuAria': 'Record actions menu',
  'base.grid.row.menuOpenDetail': 'Open details',
  'base.grid.row.menuDuplicate': 'Duplicate record',
  'base.grid.row.menuInsertBelow': 'New record below',
  'base.grid.row.menuReorder': 'Drag to reorder',
  'base.grid.row.menuMoveToTrash': 'Move to trash',
  'base.grid.row.menuMoveSelectedToTrash': 'Move {count} records to trash',
  'base.grid.row.duplicateUnavailable': 'Record duplication is unavailable here.',
  'base.grid.row.deleteBatchUnavailable':
    'Moving multiple records to the trash is unavailable here.',
  'base.grid.row.reorderBatchUnavailable': 'Dragging multiple records at once is unavailable here.',
  'base.grid.row.restorePrompt': 'Moved {count} record(s) to trash',
  'base.grid.row.restoreAction': 'Undo',
  'base.grid.row.restoreUnavailable': 'Restoring records from the trash is unavailable here.',
  'base.grid.row.restoreBatchUnavailable':
    'Restoring multiple records at once is unavailable here.',
  'base.grid.row.restoreBatchConflict':
    'Some records changed or left the trash. None of the {count} records were restored.',
  'base.grid.batch.editTitle': 'Batch edit ({count} selected records)',
  'base.grid.batch.editColumnLabel': 'Column to update',
  'base.grid.batch.editValueLabel': 'New value',
  'base.grid.batch.editClearToggle': 'Clear value',
  'base.grid.batch.editTextPlaceholder': 'Enter text…',
  'base.grid.batch.editNumberPlaceholder': 'Enter number…',
  'base.grid.batch.editInvalidNumber': 'Enter a valid number',
  'base.grid.batch.editCheckboxChecked': 'Checked',
  'base.grid.batch.editCheckboxUnchecked': 'Unchecked',
  'base.grid.batch.editSelectPlaceholder': 'Choose an option…',
  'base.grid.batch.editNoOptions': 'No options are configured for this column.',
  'base.grid.batch.editAssigneePlaceholder': 'Choose an assignee…',
  'base.grid.batch.editLoadingAssignees': 'Loading assignees…',
  'base.grid.batch.editChunkNotice':
    '{count} records selected. Up to {limit} can be updated at once, so changes will be saved in {chunks} batches.',
  'base.grid.batch.editSubmitting': 'Updating…',
  'base.grid.batch.editConfirm': 'Apply to {count} records',
  'base.grid.batch.editUnavailable': 'Bulk editing of records is unavailable here.',
  'base.grid.batch.editTooMany': 'You can edit up to {maxRows} records at once. {count} selected.',
  'base.grid.batch.editConflictRow':
    'Record “{row}” was modified by another operation. No changes in this batch were saved.',
  'base.grid.batch.editConflictGeneric':
    'Some records were modified by another operation. No changes in this batch were saved.',
  'base.grid.batch.editPartialConflictRow':
    'The first {committed} records were updated. Batch {chunk} stopped because “{row}” changed.',
  'base.grid.batch.editTaskStatusRequired':
    'Task statuses cannot be edited in bulk here. Change them one by one, or use Approve, Return, Move to To Do or Cancel task in the task menu.',
};

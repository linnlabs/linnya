import { duplicateColumnInUseCode } from '../../../../shared/features/columnManagement/messages';
import {
  COLUMN_STRUCTURE_MESSAGES_EN,
  COLUMN_STRUCTURE_MESSAGES_ZH,
} from './columnStructureMessages';
import { ROW_WRITE_MESSAGES_EN, ROW_WRITE_MESSAGES_ZH } from './rowWriteMessages';
import { TASK_COLUMN_MESSAGES_EN, TASK_COLUMN_MESSAGES_ZH } from './taskColumnMessages';
import { VIEW_QUERY_MESSAGES_EN, VIEW_QUERY_MESSAGES_ZH } from './viewQueryMessages';

export type GridTranslateFn = (message: string) => string;

/** 单元格、编辑器、工具条、统计与冲突等网格本身的文案；列结构、视图查询、成批写入各有分表。 */
const GRID_CORE_MESSAGES_ZH = {
  'base.grid.action.cancel': '取消',
  'base.grid.action.close': '关闭',
  'base.grid.action.clearIssues': '清除标注',
  'base.grid.action.done': '完成',
  'base.grid.action.undo': '撤销',
  'base.grid.copy.progress': '正在准备复制内容：{loaded} / {total} 条',
  'base.grid.copy.tooManyRows':
    '单次最多复制 {maxRows} 条记录，已选 {rowCount} 条。请缩小选区或导出。',
  'base.grid.copy.tooManyCells':
    '单次复制上限为 {maxCells} 个单元格，当前选中 {cellCount} 个，请缩小选区或改用导出。',
  'base.grid.copy.clipboardUnavailable': '当前无法将内容复制到剪贴板。',
  'base.grid.copy.failed': '复制失败，请重试。',
  'base.grid.copy.writeFailed': '写入剪贴板失败。',
  'base.grid.column.resizeAria': '调整列宽：{column}',
  'base.grid.column.reorderNotFound': '未找到要调整顺序的列。',
  'base.grid.column.titlePinnedReorder': '标题列固定在首列，不可调整顺序。',
  'base.grid.column.titlePinnedBefore': '标题列始终位于首列，其他列不可移到其前面。',
  'base.grid.column.hideNotFound': '未找到要隐藏的列。',
  'base.grid.column.titleCannotHide': '标题列不可隐藏。',
  'base.grid.column.keepAtLeastOne': '表格至少需要保留一列。',
  'base.grid.column.resizeUnavailable': '当前无法保存列宽。',
  'base.grid.column.reorderUnavailable': '当前无法保存列顺序。',
  'base.grid.column.hideUnavailable': '当前无法保存列的显示设置。',
  'base.grid.conflict.titleUpdated': '单元格编辑冲突',
  'base.grid.conflict.titleMissing': '记录已失效',
  'base.grid.conflict.latestLabel': '最新内容',
  'base.grid.conflict.draftLabel': '我的草稿',
  'base.grid.conflict.emptyValue': '（空）',
  'base.grid.conflict.useMine': '使用草稿',
  'base.grid.conflict.useLatest': '使用最新内容',
  'base.grid.edit.submitFailed': '提交失败：{reason}。可重试。',
  'base.grid.edit.uniqueConflict': '该值已用于“{title}”，此列不允许重复。',
  'base.grid.edit.untitledRecord': '未命名记录',
  'base.grid.edit.openUniqueConflict': '打开该记录',
  'base.grid.edit.submitUnknownError': '提交失败，连接可能已断开，可重试。',
  'base.grid.edit.submitTimeout': '提交超时，连接可能已断开，可重试或取消。',
  'base.grid.edit.conflictReadFailed': '单元格已被修改，但未能读取最新内容：{reason}。请重试。',
  'base.grid.edit.conflictReadTimeout': '单元格已被修改，读取最新内容超时。请稍后重试。',
  'base.view.invalid.filter': '列「{field}」的筛选条件已失效，已跳过。',
  'base.view.invalid.sort': '列「{field}」的排序已失效，已跳过。',
  'base.view.invalid.group': '列「{field}」的分组已失效，已跳过。',
  'base.grid.column.menuAria': '列菜单：{column}',
  'base.grid.column.addAria': '新建列',
  'base.grid.column.menu.filterBy': '按此列筛选',
  'base.grid.column.menu.clearFilter': '清除此列筛选',
  'base.grid.column.filtered': '已按此列筛选',
  'base.grid.column.menu.groupBy': '按此列分组',
  'base.grid.column.menu.ungroup': '取消按此列分组',
  'base.grid.column.menu.edit': '编辑列',
  'base.grid.column.menu.insertLeft': '在左侧新建列',
  'base.grid.column.menu.insertRight': '在右侧新建列',
  'base.grid.column.menu.duplicate': '复制列',
  'base.grid.column.menu.freezeToHere': '冻结到此列',
  'base.grid.column.menu.unfreeze': '取消冻结',
  'base.grid.column.menu.hide': '隐藏列',
  'base.grid.column.menu.delete': '删除列',
  'base.grid.validation.invalidCurrency': '请输入金额数字，例如 1234.5 或 ¥1,234.50。',
  'base.grid.validation.invalidPercent': '请输入百分数，例如 25 或 25%。',
  'base.grid.validation.invalidEmail': '请输入包含 @ 和带点域名的邮箱地址，例如 name@example.com。',
  'base.grid.validation.invalidRating': '请输入 0 到本列上限之间的整数评分。',
  'base.grid.validation.invalidColor':
    '请输入色值，例如 #1F6FEB、#abc 或 rgb(31,111,235)，多个颜色以逗号分隔；不支持带透明度的写法。',
  'base.grid.copyValue.aria': '复制 {value}',
  'base.grid.copyValue.done': '已复制',
  'base.grid.rating.starAria': '评为 {score} 分',
  'base.grid.rating.clearHint': '再次点击当前星级可清空评分。',
  'base.grid.color.add': '添加颜色',
  'base.grid.color.remove': '移除 {color}',
  'base.grid.color.pick': '使用系统取色器修改 {color}',
  'base.grid.color.inputLabel': '色值',
  'base.grid.color.empty': '暂无颜色。点击“添加颜色”或直接输入色值。',
  'base.grid.validation.invalidDate': '请输入有效日期（如 2026-12-10）。',
  'base.grid.validation.invalidDateTime': '请输入有效日期时间（如 2026-12-10 09:30）。',
  'base.grid.validation.invalidUrl': '请输入带协议的完整网址（如 https://example.com）。',
  'base.grid.validation.invalidCheckbox': '复选框列仅支持是/否或 true/false。',
  'base.grid.validation.invalidOption': '未找到匹配的选项“{value}”。',
  'base.grid.validation.structuredPasteUnsupported': '此列仅支持通过粘贴空白内容清空单元格。',
  'base.grid.checkbox.yes': '是',
  'base.grid.checkbox.no': '否',
  'base.grid.checkbox.toggleAria': '切换勾选：{column}',
  'base.grid.url.openAria': '打开链接：{url}',
  'base.grid.choice.searchPlaceholder': '搜索选项…',
  'base.grid.choice.empty': '无匹配的选项',
  'base.grid.choice.clear': '清空',
  'base.grid.choice.createOption': '新建选项「{name}」',
  'base.grid.choice.creatingOption': '正在新建选项「{name}」…',
  'base.grid.choice.createOptionFailed': '新建选项失败：{reason}',
  'base.grid.choice.createOptionSyncFailed': '选项已新建，请重新打开菜单后选择。',
  'base.grid.date.placeholder': 'YYYY-MM-DD',
  'base.grid.datetime.placeholder': 'YYYY-MM-DD HH:mm',
  'base.grid.date.today': '今天',
  'base.grid.date.clear': '清空',
  'base.grid.datetime.timeLabel': '时间',
  'base.grid.relation.searchPlaceholder': '搜索目标记录…',
  'base.grid.relation.loading': '正在搜索目标记录…',
  'base.grid.relation.empty': '无匹配的目标记录',
  'base.grid.relation.unavailable': '当前无法搜索关联记录。',
  'base.grid.relation.inTrash': '已移入回收站',
  'base.grid.relation.createLinkedRow': '新建『{title}』',
  'base.grid.relation.createLinkedRowInTable': '新建『{title}』（{table}）',
  'base.grid.relation.creatingLinkedRow': '正在新建『{title}』…',
  'base.grid.relation.createLinkedRowUnavailable': '当前无法新建关联记录。',
  'base.grid.relation.targetTablesFailed': '读取可新建记录的表失败：{reason}',
  'base.grid.relation.candidatesFailed': '读取目标记录失败：{reason}',
  'base.grid.assignee.loadFailed': '读取人员失败：{reason}',
  'base.grid.relation.undoUnlinkedOnly': '已解除关联，目标表中新建的记录仍保留。',
  'base.grid.assignee.searchPlaceholder': '搜索人员',
  'base.grid.assignee.empty': '暂无可选人员',
  'base.grid.assignee.user': '我',
  'base.grid.assignee.agent': 'Agent',
  'base.grid.assignee.external': '外部 Agent',
  'base.grid.assignee.clear': '清空人员',
  'base.grid.image.empty': '暂无图片',
  'base.grid.image.add': '选择图片',
  'base.grid.image.pickLocal': '选择图片文件',
  'base.grid.image.libraryTitle': '项目图片',
  'base.grid.image.librarySearchPlaceholder': '搜索项目图片…',
  'base.grid.image.libraryEmpty': '无匹配的项目图片',
  'base.grid.image.selected': '封面',
  'base.grid.image.setSelected': '设为封面',
  'base.grid.image.removeAria': '移除图片：{id}',
  'base.grid.image.thumbnailAlt': '图片缩略图 {id}',
  'base.grid.image.previewAria': '查看大图：{id}',
  'base.grid.image.uploadUnavailable': '当前不支持粘贴或拖入图片。',
  'base.grid.image.uploadFailed': '上传图片失败：{reason}',
  'base.grid.editor.offscreenNotice': '单元格已滚出可见范围，草稿已保留。',
  'base.grid.editor.locateCell': '定位单元格',
  'base.grid.toolbar.aria': '视图工具条',
  'base.grid.toolbar.addRecord': '新建记录',
  'base.grid.toolbar.addRecordAria': '新建记录（⇧Enter）',
  'base.grid.toolbar.filter': '筛选',
  'base.grid.toolbar.filterActiveAria': '筛选：{count} 个条件',
  'base.grid.toolbar.sort': '排序',
  'base.grid.toolbar.sortActiveAria': '排序：{count} 条规则',
  'base.grid.toolbar.group': '分组',
  'base.grid.toolbar.columns': '显示的列',
  'base.grid.toolbar.columnsTitle': '显示的列',
  'base.grid.toolbar.columnsShowAll': '全部显示',
  'base.grid.toolbar.columnsPinned': '首列固定',
  'base.grid.toolbar.columnsDragAria': '拖动调整列顺序：{column}',
  'base.grid.toolbar.rowHeight': '行高',
  'base.grid.toolbar.rowHeightActive': '行高：{label}',
  'base.grid.toolbar.rowHeightShort': '低',
  'base.grid.toolbar.rowHeightMedium': '中',
  'base.grid.toolbar.rowHeightTall': '高',
  'base.grid.toolbar.rowHeightExtraTall': '超高',
  'base.grid.toolbar.find': '查找',
  'base.grid.toolbar.findAria': '查找（⌘F）',
  'base.grid.toolbar.undoAria': '撤销（⌘Z）',
  'base.grid.toolbar.redoAria': '重做（⇧⌘Z）',
  'base.grid.undo.partialSkipped': '有 {count} 个单元格已被修改，未撤销',
  'base.grid.redo.partialSkipped': '有 {count} 个单元格已被修改，未重做',
  'base.grid.undo.partialRowSkipped': '有 {count} 条记录已被修改，未撤销。',
  'base.grid.undo.partialRowsSkipped': '有 {count} 条记录已被修改，未撤销。',
  'base.grid.redo.partialRowSkipped': '有 {count} 条记录已被修改，未重做。',
  'base.grid.redo.partialRowsSkipped': '有 {count} 条记录已被修改，未重做。',
  'base.grid.undo.unavailable': '此操作当前无法撤销。',
  'base.grid.redo.unavailable': '此操作当前无法重做。',
  'base.grid.toolbar.clearAll': '清空',
  'base.grid.footer.recordCount': '共 {count} 条记录',
  'base.grid.source.agentWritten': 'Agent 写入',
  'base.grid.source.agentWrittenAt': 'Agent 写入 · {time}',
  'base.grid.statistics.calculate': '统计',
  'base.grid.statistics.none': '不统计',
  'base.grid.statistics.filled': '已填',
  'base.grid.statistics.unfilled': '未填',
  'base.grid.statistics.sum': '求和',
  'base.grid.statistics.average': '平均',
  'base.grid.statistics.min': '最小',
  'base.grid.statistics.max': '最大',
  'base.grid.statistics.columnTriggerAria': '选择「{column}」列统计方式',
  'base.grid.statistics.loadFailed': '加载列统计失败：{reason}',
  'base.grid.statistics.saveFailed': '保存列统计设置失败。',
  'base.grid.statistics.saveFailedReason': '保存列统计设置失败：{reason}',
  'base.grid.emptyGuide.title': '暂无记录',
  'base.grid.emptyGuide.description': '可通过新建记录、粘贴表格或导入 CSV 添加数据。',
  'base.grid.emptyGuide.addRow': '新建记录',
  'base.grid.emptyGuide.pasteTable': '从剪贴板粘贴表格',
  'base.grid.emptyGuide.importCsv': '导入 CSV',
  'base.grid.emptyGuide.pasteHint': '可复制表格内容后粘贴，或直接在表格中按 ⌘V / Ctrl+V。',
  'base.grid.emptyGuide.filteredTitle': '无匹配记录',
  'base.grid.emptyGuide.filteredDescription': '可调整或清除筛选条件以查看其他记录。',
  'base.grid.emptyGuide.clearFilter': '清除筛选',
  'base.grid.noColumns.hint': '本表尚无列。新建列后可创建和整理记录。',
  'base.grid.noColumns.hintReadonly': '本表尚无列。',
  'base.grid.noColumns.addColumn': '新建列',
} as const;

/**
 * 网格自持的文案键与中英文默认值；主线可将本表键名统一登记进共享 localization/messages.ts。
 * 宿主未登记新键前，运行时自动回落到本表中文默认值；登记后 `translate(key)` 优先按当前语言返回。
 */
export const GRID_MESSAGES_ZH = {
  ...GRID_CORE_MESSAGES_ZH,
  ...COLUMN_STRUCTURE_MESSAGES_ZH,
  ...VIEW_QUERY_MESSAGES_ZH,
  ...ROW_WRITE_MESSAGES_ZH,
  ...TASK_COLUMN_MESSAGES_ZH,
} as const;

export type GridMessageKey = keyof typeof GRID_MESSAGES_ZH;

const GRID_CORE_MESSAGES_EN: Readonly<Record<keyof typeof GRID_CORE_MESSAGES_ZH, string>> = {
  'base.grid.action.cancel': 'Cancel',
  'base.grid.action.close': 'Close',
  'base.grid.action.clearIssues': 'Clear highlights',
  'base.grid.action.done': 'Done',
  'base.grid.action.undo': 'Undo',
  'base.grid.copy.progress': 'Preparing to copy: {loaded} / {total} records',
  'base.grid.copy.tooManyRows':
    'The copy limit is {maxRows} records, and {rowCount} are selected. Select fewer records or export them.',
  'base.grid.copy.tooManyCells':
    'Copy limit is {maxCells} cells ({cellCount} selected). Narrow the selection or use export.',
  'base.grid.copy.clipboardUnavailable': 'Copying to the clipboard is unavailable here.',
  'base.grid.copy.failed': 'Copy failed. Please try again.',
  'base.grid.copy.writeFailed': 'Failed to write to clipboard.',
  'base.grid.column.resizeAria': 'Resize column: {column}',
  'base.grid.column.reorderNotFound': 'Column to reorder was not found.',
  'base.grid.column.titlePinnedReorder': 'The title column stays first and cannot be moved.',
  'base.grid.column.titlePinnedBefore':
    'The title column stays first; other columns cannot be moved before it.',
  'base.grid.column.hideNotFound': 'Column to hide was not found.',
  'base.grid.column.titleCannotHide': 'The title column cannot be hidden.',
  'base.grid.column.keepAtLeastOne': 'At least one column must remain visible.',
  'base.grid.column.resizeUnavailable': 'Column widths cannot be saved here.',
  'base.grid.column.reorderUnavailable': 'Column order cannot be saved here.',
  'base.grid.column.hideUnavailable': 'Column visibility cannot be saved here.',
  'base.grid.conflict.titleUpdated': 'Cell edit conflict',
  'base.grid.conflict.titleMissing': 'Record no longer available',
  'base.grid.conflict.latestLabel': 'Latest value',
  'base.grid.conflict.draftLabel': 'Your draft',
  'base.grid.conflict.emptyValue': '(Empty)',
  'base.grid.conflict.useMine': 'Use draft',
  'base.grid.conflict.useLatest': 'Use latest value',
  'base.grid.edit.submitFailed': 'Submission failed: {reason}. Try again.',
  'base.grid.edit.uniqueConflict':
    'This value is already used by “{title}”. This column does not allow duplicates.',
  'base.grid.edit.untitledRecord': 'Untitled record',
  'base.grid.edit.openUniqueConflict': 'Open record',
  'base.grid.edit.submitUnknownError':
    'The submission failed. The connection may have been lost. Please retry.',
  'base.grid.edit.submitTimeout':
    'The submission timed out. The connection may have been lost. Retry or cancel the submission.',
  'base.grid.edit.conflictReadFailed':
    'The cell changed, but the latest value could not be loaded: {reason}. Please retry.',
  'base.grid.edit.conflictReadTimeout':
    'The cell changed, and loading the latest value timed out. Retry later.',
  'base.view.invalid.filter': 'The filter on “{field}” no longer applies and was skipped.',
  'base.view.invalid.sort': 'Sorting by “{field}” no longer applies and was skipped.',
  'base.view.invalid.group': 'Grouping by “{field}” no longer applies and was skipped.',
  'base.grid.column.menuAria': 'Column menu: {column}',
  'base.grid.column.addAria': 'New column',
  'base.grid.column.menu.filterBy': 'Filter by column',
  'base.grid.column.menu.clearFilter': 'Clear column filter',
  'base.grid.column.filtered': 'Filtered by this column',
  'base.grid.column.menu.groupBy': 'Group by column',
  'base.grid.column.menu.ungroup': 'Clear grouping',
  'base.grid.column.menu.edit': 'Edit column',
  'base.grid.column.menu.insertLeft': 'New column to the left',
  'base.grid.column.menu.insertRight': 'New column to the right',
  'base.grid.column.menu.duplicate': 'Duplicate column',
  'base.grid.column.menu.freezeToHere': 'Freeze up to here',
  'base.grid.column.menu.unfreeze': 'Unfreeze columns',
  'base.grid.column.menu.hide': 'Hide column',
  'base.grid.column.menu.delete': 'Delete column',
  'base.grid.validation.invalidCurrency': 'Enter an amount, such as 1234.5 or ¥1,234.50.',
  'base.grid.validation.invalidPercent': 'Enter a percentage, such as 25 or 25%.',
  'base.grid.validation.invalidEmail':
    'Enter an email address with @ and a dotted domain, such as name@example.com.',
  'base.grid.validation.invalidRating': 'Enter a whole number from 0 to the column maximum.',
  'base.grid.validation.invalidColor':
    'Enter colors such as #1F6FEB, #abc or rgb(31,111,235), separated by commas. Transparency is not supported.',
  'base.grid.copyValue.aria': 'Copy {value}',
  'base.grid.copyValue.done': 'Copied',
  'base.grid.rating.starAria': 'Rate {score}',
  'base.grid.rating.clearHint': 'Click the current star again to clear the rating.',
  'base.grid.color.add': 'Add color',
  'base.grid.color.remove': 'Remove {color}',
  'base.grid.color.pick': 'Change {color} with the system color picker',
  'base.grid.color.inputLabel': 'Color values',
  'base.grid.color.empty': 'No colors. Click Add color or type a color value.',
  'base.grid.validation.invalidDate': 'Enter a valid date (e.g. 2026-12-10).',
  'base.grid.validation.invalidDateTime': 'Enter a valid date and time (e.g. 2026-12-10 09:30).',
  'base.grid.validation.invalidUrl': 'Enter a full URL with protocol (e.g. https://example.com).',
  'base.grid.validation.invalidCheckbox': 'Checkbox columns accept yes/no or true/false.',
  'base.grid.validation.invalidOption': 'No option matches “{value}”.',
  'base.grid.validation.structuredPasteUnsupported':
    'Pasting blank content is the only supported paste operation for this column.',
  'base.grid.checkbox.yes': 'Yes',
  'base.grid.checkbox.no': 'No',
  'base.grid.checkbox.toggleAria': 'Toggle checkbox: {column}',
  'base.grid.url.openAria': 'Open link: {url}',
  'base.grid.choice.searchPlaceholder': 'Search options…',
  'base.grid.choice.empty': 'No matching options',
  'base.grid.choice.clear': 'Clear',
  'base.grid.choice.createOption': 'New option “{name}”',
  'base.grid.choice.creatingOption': 'Creating option “{name}”…',
  'base.grid.choice.createOptionFailed': 'Failed to create option: {reason}',
  'base.grid.choice.createOptionSyncFailed':
    'The option was created. Reopen the menu to select it.',
  'base.grid.date.placeholder': 'YYYY-MM-DD',
  'base.grid.datetime.placeholder': 'YYYY-MM-DD HH:mm',
  'base.grid.date.today': 'Today',
  'base.grid.date.clear': 'Clear',
  'base.grid.datetime.timeLabel': 'Time',
  'base.grid.relation.searchPlaceholder': 'Search target records…',
  'base.grid.relation.loading': 'Searching records…',
  'base.grid.relation.empty': 'No matching records',
  'base.grid.relation.unavailable': 'Linked record search is unavailable here.',
  'base.grid.relation.inTrash': 'Moved to trash',
  'base.grid.relation.createLinkedRow': 'Create “{title}”',
  'base.grid.relation.createLinkedRowInTable': 'Create “{title}” ({table})',
  'base.grid.relation.creatingLinkedRow': 'Creating “{title}”…',
  'base.grid.relation.createLinkedRowUnavailable': 'Linked records cannot be created here.',
  'base.grid.relation.targetTablesFailed':
    'Could not load the tables to create a record in: {reason}',
  'base.grid.relation.candidatesFailed': 'Could not load target records: {reason}',
  'base.grid.assignee.loadFailed': 'Could not load people: {reason}',
  'base.grid.relation.undoUnlinkedOnly':
    'The link was removed. The new record in the target table was retained.',
  'base.grid.assignee.searchPlaceholder': 'Search people',
  'base.grid.assignee.empty': 'No people available',
  'base.grid.assignee.user': 'Me',
  'base.grid.assignee.agent': 'Agent',
  'base.grid.assignee.external': 'External Agent',
  'base.grid.assignee.clear': 'Clear person',
  'base.grid.image.empty': 'No images',
  'base.grid.image.add': 'Choose image',
  'base.grid.image.pickLocal': 'Choose image file',
  'base.grid.image.libraryTitle': 'Project images',
  'base.grid.image.librarySearchPlaceholder': 'Search project images…',
  'base.grid.image.libraryEmpty': 'No matching project images',
  'base.grid.image.selected': 'Cover',
  'base.grid.image.setSelected': 'Set as cover',
  'base.grid.image.removeAria': 'Remove image: {id}',
  'base.grid.image.thumbnailAlt': 'Image thumbnail {id}',
  'base.grid.image.previewAria': 'Preview full image: {id}',
  'base.grid.image.uploadUnavailable': 'Pasting or dropping images is unavailable here.',
  'base.grid.image.uploadFailed': 'Image upload failed: {reason}',
  'base.grid.editor.offscreenNotice': 'The cell scrolled out of view. The draft was kept.',
  'base.grid.editor.locateCell': 'Scroll to cell',
  'base.grid.toolbar.aria': 'View toolbar',
  'base.grid.toolbar.addRecord': 'New record',
  'base.grid.toolbar.addRecordAria': 'New record (⇧Enter)',
  'base.grid.toolbar.filter': 'Filter',
  'base.grid.toolbar.filterActiveAria': 'Filter: {count} conditions',
  'base.grid.toolbar.sort': 'Sort',
  'base.grid.toolbar.sortActiveAria': 'Sort: {count} rules',
  'base.grid.toolbar.group': 'Group',
  'base.grid.toolbar.columns': 'Columns',
  'base.grid.toolbar.columnsTitle': 'Visible columns',
  'base.grid.toolbar.columnsShowAll': 'Show all',
  'base.grid.toolbar.columnsPinned': 'Pinned',
  'base.grid.toolbar.columnsDragAria': 'Drag to reorder column: {column}',
  'base.grid.toolbar.rowHeight': 'Row height',
  'base.grid.toolbar.rowHeightActive': 'Row height: {label}',
  'base.grid.toolbar.rowHeightShort': 'Low',
  'base.grid.toolbar.rowHeightMedium': 'Medium',
  'base.grid.toolbar.rowHeightTall': 'High',
  'base.grid.toolbar.rowHeightExtraTall': 'Extra high',
  'base.grid.toolbar.find': 'Find',
  'base.grid.toolbar.findAria': 'Find (⌘F)',
  'base.grid.toolbar.undoAria': 'Undo (⌘Z)',
  'base.grid.toolbar.redoAria': 'Redo (⇧⌘Z)',
  'base.grid.undo.partialSkipped': '{count} cells were modified elsewhere and were not undone.',
  'base.grid.redo.partialSkipped': '{count} cells were modified elsewhere and were not redone.',
  'base.grid.undo.partialRowSkipped': '{count} record was modified elsewhere and was not undone.',
  'base.grid.undo.partialRowsSkipped': '{count} records were modified elsewhere and were not undone.',
  'base.grid.redo.partialRowSkipped': '{count} record was modified elsewhere and was not redone.',
  'base.grid.redo.partialRowsSkipped': '{count} records were modified elsewhere and were not redone.',
  'base.grid.undo.unavailable': 'This action cannot be undone here.',
  'base.grid.redo.unavailable': 'This action cannot be redone here.',
  'base.grid.toolbar.clearAll': 'Clear',
  'base.grid.footer.recordCount': '{count} records',
  'base.grid.source.agentWritten': 'Written by Agent',
  'base.grid.source.agentWrittenAt': 'Written by Agent · {time}',
  'base.grid.statistics.calculate': 'Calculate',
  'base.grid.statistics.none': 'None',
  'base.grid.statistics.filled': 'Filled',
  'base.grid.statistics.unfilled': 'Empty',
  'base.grid.statistics.sum': 'Sum',
  'base.grid.statistics.average': 'Average',
  'base.grid.statistics.min': 'Min',
  'base.grid.statistics.max': 'Max',
  'base.grid.statistics.columnTriggerAria': 'Choose statistic for column “{column}”',
  'base.grid.statistics.loadFailed': 'Failed to load column statistics: {reason}',
  'base.grid.statistics.saveFailed': 'Failed to save column statistics.',
  'base.grid.statistics.saveFailedReason': 'Failed to save column statistics: {reason}',
  'base.grid.emptyGuide.title': 'No records',
  'base.grid.emptyGuide.description':
    'Records can be added by creating a record, pasting a table, or importing a CSV file.',
  'base.grid.emptyGuide.addRow': 'New record',
  'base.grid.emptyGuide.pasteTable': 'Paste table from clipboard',
  'base.grid.emptyGuide.importCsv': 'Import CSV',
  'base.grid.emptyGuide.pasteHint':
    'Copy tabular data before pasting, or press Cmd/Ctrl+V in the table.',
  'base.grid.emptyGuide.filteredTitle': 'No matching records',
  'base.grid.emptyGuide.filteredDescription':
    'Adjust or clear the filter conditions to view other records.',
  'base.grid.emptyGuide.clearFilter': 'Clear filter',
  'base.grid.noColumns.hint':
    'This table has no columns. Create a column to add and organize records.',
  'base.grid.noColumns.hintReadonly': 'This table has no columns.',
  'base.grid.noColumns.addColumn': 'New column',
};

export const GRID_MESSAGES_EN: Readonly<Record<GridMessageKey, string>> = {
  ...GRID_CORE_MESSAGES_EN,
  ...COLUMN_STRUCTURE_MESSAGES_EN,
  ...VIEW_QUERY_MESSAGES_EN,
  ...ROW_WRITE_MESSAGES_EN,
  ...TASK_COLUMN_MESSAGES_EN,
};

export const GRID_SHARED_MESSAGE_FALLBACKS = {
  'base.grid.filter.op.due': '已到期',
  'base.group.unavailable': '目标不可用',
  'base.group.untitled': '未命名记录',
} as const;

export type GridSharedFallbackKey = keyof typeof GRID_SHARED_MESSAGE_FALLBACKS;

export function isGridMessageKey(value: string): value is GridMessageKey {
  return Object.prototype.hasOwnProperty.call(GRID_MESSAGES_ZH, value);
}

export function formatGridSharedMessage(
  translate: GridTranslateFn,
  key: GridSharedFallbackKey,
  params?: Readonly<Record<string, string | number>>
): string {
  const fromHost = translate(key);
  const template = fromHost && fromHost !== key ? fromHost : GRID_SHARED_MESSAGE_FALLBACKS[key];
  return interpolateGridMessage(template, params);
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
  if (Object.prototype.hasOwnProperty.call(GRID_SHARED_MESSAGE_FALLBACKS, message)) {
    return interpolateGridMessage(
      GRID_SHARED_MESSAGE_FALLBACKS[message as GridSharedFallbackKey],
      params
    );
  }
  return interpolateGridMessage(message, params);
}

type ColumnUndoConflict = 'undo_conflict' | typeof duplicateColumnInUseCode;

export function isColumnUndoConflict(code: string): code is ColumnUndoConflict {
  return code === 'undo_conflict' || code === duplicateColumnInUseCode;
}

export function formatColumnUndoConflict(translate: GridTranslateFn, code: ColumnUndoConflict): string {
  return formatGridMessage(
    translate,
    code === duplicateColumnInUseCode
      ? 'base.grid.column.duplicateInUse'
      : 'base.grid.column.undoConflictFallback'
  );
}

export function defaultGridMessageTranslate(message: string): string {
  if (isGridMessageKey(message)) return GRID_MESSAGES_ZH[message];
  if (Object.prototype.hasOwnProperty.call(GRID_SHARED_MESSAGE_FALLBACKS, message)) {
    return GRID_SHARED_MESSAGE_FALLBACKS[message as GridSharedFallbackKey];
  }
  return message;
}

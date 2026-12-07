import {
  GENERATION_MESSAGES_ZH,
  GENERATION_MESSAGES_EN,
} from '../grid/definitions/generationMessages';
import { TASK_MESSAGES_ZH, TASK_MESSAGES_EN } from '../grid/definitions/taskMessages';
import { BOARD_MESSAGES_ZH, BOARD_MESSAGES_EN } from '../board/definitions/boardMessages';
import { GALLERY_MESSAGES_ZH, GALLERY_MESSAGES_EN } from '../gallery/definitions/galleryMessages';
import type { MessageCatalogContribution } from '@app/localization';
import { GRID_MESSAGES_EN, GRID_MESSAGES_ZH } from '../grid/definitions/gridMessages';
import {
  RECORD_DETAIL_MESSAGES_EN,
  RECORD_DETAIL_MESSAGES_ZH,
} from '../recordDetail/definitions/recordDetailMessages';
import {
  VIEW_TABS_MESSAGES_EN,
  VIEW_TABS_MESSAGES_ZH,
} from '../viewTabs/definitions/viewTabsMessages';
import manifest from '../../../../plugin.json';

// 侧栏把默认名称原样交给 Workspace，名称须带扩展名才能按文件路径访问。
const [fileType] = manifest.ownedFileTypes;

// 独立开发页保留自己的回退目录；正式页面只登记仍对用户开放的任务操作。
function reviewMessages({
  'base.grid.task.actionClaim': _claim,
  'base.grid.task.actionSubmit': _submit,
  'base.grid.task.actionRelease': _release,
  'base.grid.task.submitNotePlaceholder': _submitNote,
  'base.grid.task.claimConflict': _conflict,
  ...active
}: typeof TASK_MESSAGES_EN) {
  return active;
}

const zh = {
  ...VIEW_TABS_MESSAGES_ZH,
  'base.image.untitled': '未命名图片',
  'base.generation.checking': '正在检查生成配置…',
  'base.group.unavailable': '目标不可用',
  'base.group.untitled': '未命名目标',
  'base.management.noTables': '项目里还没有表。',
  'base.management.noWaiting': '现在没有等你处理的任务。',
  'base.csv.file': '文件',
  'base.csv.chooseFile': '选择文件',
  'base.csv.columns': '列',
  'base.csv.dismiss': '取消',
  'base.grid.filter.op.due': '已到期',
  'base.document.more': '表格操作',
  'base.document.copyName': '{name} 副本',
  ...BOARD_MESSAGES_ZH,
  'base.creator.user': '我',
  'base.creator.external': '外部执行者',
  'base.creator.plugin': '插件',
  'base.creator.run': 'Agent',
  'base.creator.subrun': '子 Agent',

  'base.csv.import': '导入 CSV',
  'base.csv.export': '导出 CSV',
  'base.csv.rows': '行',
  'base.csv.save': '保存',
  'base.csv.invalid': '无法解析的格子',
  'base.csv.create': '新建文本列',
  'base.csv.match': '匹配已有列',
  'base.csv.skip': '跳过',
  'base.csv.sample': '预览前 20 行',
  'base.csv.cancel': '停止导入',
  'base.csv.missingAssets': '无法取得文件名的附件',
  'base.csv.loss': '关系导出为标题，图片只导出文件名。',

  'base.template.novel': '小说写作',
  'base.template.novel.description': '人物、章节、设定与写作任务',
  'base.template.research': '长期研究',
  'base.template.research.description': '信息源、研究资料、判断与跟进任务',

  'base.management.title': '项目管理',
  'base.management.unknownAssignee': '未知执行者',
  'base.management.tasks': '项目任务',
  'base.management.tables': '项目里的表',
  'base.management.task': '任务',
  'base.management.table': '表名',
  'base.management.status': '状态',
  'base.management.assignee': '负责人',
  'base.management.due': '截止日期',
  'base.management.note': '交付或退回意见',
  'base.management.total': '行数',
  'base.management.progress': '任务进度',
  'base.management.updated': '最近变化',
  'base.management.creator': '创建者',
  'base.management.waiting': '等我处理',
  'base.management.all': '全部',
  'base.management.todo': '待办',
  'base.management.doing': '进行中',
  'base.management.review': '待审核',
  'base.management.done': '完成',
  'base.management.canceled': '取消',
  'base.management.noTasks': '没有符合条件的任务',

  ...GALLERY_MESSAGES_ZH,
  ...GRID_MESSAGES_ZH,
  ...GENERATION_MESSAGES_ZH,
  'base.grid.generation.failureImageShapeMismatch':
    '图片尺寸形式与当前模型不匹配。请更换尺寸形式或图片模型后重试。',
  ...reviewMessages(TASK_MESSAGES_ZH),
  'base.document.addView': '新建视图',
  'base.document.renameView': '重命名视图',
  'base.document.removeView': '删除视图',
  'base.document.name': '视图名称',
  'base.document.grid': '表格',
  'base.document.kanban': '看板',
  'base.document.gallery': '画廊',

  ...RECORD_DETAIL_MESSAGES_ZH,
  'base.document.createSimilar': '确认新建相近名称的列',
  'base.document.localUser': '本机用户',
  'base.document.linkUnavailable': '无法使用系统浏览器打开此链接',
  'base.document.columnName': '列名',
  'base.document.columnType': '列类型',
  'base.document.targetTable': '目标表',
  'base.document.options': '选项（每行一个）',
  'base.document.undoRemove': '撤回删除列',
  'base.document.label': fileType.label,
  'base.document.create': '新建多维表格',
  'base.document.untitled': `未命名多维表格${fileType.extension}`,
  'base.document.empty': '还没有列',
  'base.document.views': '表格视图',
  'base.view.invalid.filter': '字段「{field}」的筛选已失效，当前结果已跳过此条件。',
  'base.view.invalid.sort': '字段「{field}」的排序已失效，当前结果已跳过此排序。',
  'base.view.invalid.group': '字段「{field}」的分组已失效，当前结果已跳过此分组。',
  'base.grid.actions': '操作',
  'base.grid.invalidNumber': '请输入有效数字',
  'base.grid.numberRange': '数字超出范围',
  'base.grid.readonlyType': '当前列类型暂不支持就地编辑',
};
const en: Record<keyof typeof zh, string> = {
  ...VIEW_TABS_MESSAGES_EN,
  'base.image.untitled': 'Untitled image',
  'base.generation.checking': 'Checking generation settings…',
  'base.management.unknownAssignee': 'Unknown assignee',
  'base.group.unavailable': 'Unavailable target',
  'base.group.untitled': 'Untitled target',
  'base.management.noTables': 'There are no tables in this project yet.',
  'base.management.noWaiting': 'No tasks are waiting for you.',
  'base.csv.file': 'File',
  'base.csv.chooseFile': 'Choose file',
  'base.csv.columns': 'Columns',
  'base.csv.dismiss': 'Cancel',
  'base.grid.filter.op.due': 'Due',
  'base.document.more': 'Table actions',
  'base.document.copyName': 'Copy of {name}',
  ...BOARD_MESSAGES_EN,
  'base.creator.user': 'Me',
  'base.creator.external': 'External executor',
  'base.creator.plugin': 'Plugin',
  'base.creator.run': 'Agent',
  'base.creator.subrun': 'Subagent',

  'base.csv.import': 'Import CSV',
  'base.csv.export': 'Export CSV',
  'base.csv.rows': 'rows',
  'base.csv.save': 'Save',
  'base.csv.invalid': 'Invalid cells',
  'base.csv.create': 'Create text column',
  'base.csv.match': 'Matched',
  'base.csv.skip': 'Skipped',
  'base.csv.sample': 'Preview first 20 rows',
  'base.csv.cancel': 'Stop import',
  'base.csv.missingAssets': 'Unresolved attachment names',
  'base.csv.loss': 'Relations export as titles and images as file names.',

  'base.template.novel': 'Novel writing',
  'base.template.novel.description': 'Characters, chapters, settings and writing tasks',
  'base.template.research': 'Long-term research',
  'base.template.research.description': 'Sources, evidence, findings and follow-up tasks',

  'base.management.title': 'Project management',
  'base.management.tasks': 'Project tasks',
  'base.management.tables': 'Project tables',
  'base.management.task': 'Task',
  'base.management.table': 'Table',
  'base.management.status': 'Status',
  'base.management.assignee': 'Assignee',
  'base.management.due': 'Due date',
  'base.management.note': 'Handoff or review note',
  'base.management.total': 'Rows',
  'base.management.progress': 'Completed / total',
  'base.management.updated': 'Last updated',
  'base.management.creator': 'Created by',
  'base.management.waiting': 'Waiting for me',
  'base.management.all': 'All',
  'base.management.todo': 'To do',
  'base.management.doing': 'In progress',
  'base.management.review': 'In review',
  'base.management.done': 'Done',
  'base.management.canceled': 'Cancelled',
  'base.management.noTasks': 'No matching tasks',

  ...GALLERY_MESSAGES_EN,
  ...GRID_MESSAGES_EN,
  ...GENERATION_MESSAGES_EN,
  'base.grid.generation.failureImageShapeMismatch':
    'This image model does not accept the selected size format. Change the size format or image model, then retry.',
  ...reviewMessages(TASK_MESSAGES_EN),
  'base.document.addView': 'New view',
  'base.document.renameView': 'Rename view',
  'base.document.removeView': 'Delete view',
  'base.document.name': 'View name',
  'base.document.grid': 'Grid',
  'base.document.kanban': 'Board',
  'base.document.gallery': 'Gallery',

  ...RECORD_DETAIL_MESSAGES_EN,
  'base.document.createSimilar': 'Create the similarly named column',
  'base.document.localUser': 'Local user',
  'base.document.linkUnavailable': 'Could not open this link with the system browser',
  'base.document.columnName': 'Column name',
  'base.document.columnType': 'Column type',
  'base.document.targetTable': 'Target table',
  'base.document.options': 'Options (one per line)',
  'base.document.undoRemove': 'Undo column deletion',
  'base.document.label': 'Multidimensional table',
  'base.document.create': 'New multidimensional table',
  'base.document.untitled': `Untitled multidimensional table${fileType.extension}`,
  'base.document.empty': 'No columns yet',
  'base.document.views': 'Table views',
  'base.view.invalid.filter': 'The filter on “{field}” is unavailable and has been skipped.',
  'base.view.invalid.sort': 'The sort on “{field}” is unavailable and has been skipped.',
  'base.view.invalid.group': 'The grouping on “{field}” is unavailable and has been skipped.',
  'base.grid.actions': 'Actions',
  'base.grid.invalidNumber': 'Enter a valid number',
  'base.grid.numberRange': 'Number is out of range',
  'base.grid.readonlyType': 'This column type does not support inline editing',
};
export const baseMessages: MessageCatalogContribution = {
  owner: manifest.id,
  catalogs: { 'zh-CN': zh, 'en-US': en },
};
export function baseText(key: keyof typeof zh) {
  return { key, fallback: zh[key] };
}

// 后端回执可以带具体原因，只有插件自己的文案键交给目录翻译。
function isBaseMessage(key: string): key is keyof typeof zh {
  return Object.prototype.hasOwnProperty.call(zh, key);
}
export function gridMessage(message: string) {
  return isBaseMessage(message) ? baseText(message) : message;
}
export function defaultGridText(message: string) {
  return isBaseMessage(message) ? zh[message] : message;
}

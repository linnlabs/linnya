import { CSV_MESSAGES_EN, CSV_MESSAGES_ZH } from '../csv/csvMessages';
import { REVIEW_MESSAGES_ZH, REVIEW_MESSAGES_EN } from '../agentReview/definitions/reviewMessages';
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
  COLUMN_MENU_MESSAGES_EN,
  COLUMN_MENU_MESSAGES_ZH,
} from '../grid/definitions/columnMenuMessages';
import {
  COLUMN_FORMAT_MESSAGES_EN,
  COLUMN_FORMAT_MESSAGES_ZH,
} from '../grid/definitions/columnFormatMessages';
import { FILE_LINK_MESSAGES_EN, FILE_LINK_MESSAGES_ZH } from '../fileLinks/definitions/fileLinkMessages';
import {
  RECORD_DETAIL_MESSAGES_EN,
  RECORD_DETAIL_MESSAGES_ZH,
} from '../recordDetail/definitions/recordDetailMessages';
import {
  VIEW_TABS_MESSAGES_EN,
  VIEW_TABS_MESSAGES_ZH,
} from '../viewTabs/definitions/viewTabsMessages';
import {
  INGEST_MESSAGES_EN,
  INGEST_MESSAGES_ZH,
} from '../ingest/definitions/ingestMessages';
import manifest from '../../../../plugin.json';

// 侧栏把默认名称原样交给 Workspace，名称须带扩展名才能按文件路径访问。
const [fileType] = manifest.ownedFileTypes;

const zh = {
  ...REVIEW_MESSAGES_ZH,
  ...VIEW_TABS_MESSAGES_ZH,
  'base.image.untitled': '未命名图片',
  'base.generation.checking': '正在检查生成配置…',
  'base.group.unavailable': '目标不可用',
  'base.group.untitled': '未命名记录',
  'base.management.noTables': '此项目尚无表格。',
  'base.management.noWaiting': '暂无待处理的任务。',
  ...CSV_MESSAGES_ZH,
  'base.grid.filter.op.due': '已到期',
  'base.document.more': '表格操作',
  'base.document.copyName': '{name} 副本',
  ...BOARD_MESSAGES_ZH,
  'base.creator.user': '我',
  'base.creator.external': '外部执行者',
  'base.creator.plugin': '插件',
  'base.creator.run': 'Agent',
  'base.creator.subrun': '子 Agent',

  'base.template.novel': '小说写作',
  'base.template.novel.description': '人物、章节、设定与写作任务',
  'base.template.research': '长期研究',
  'base.template.research.description': '信息源、研究资料、判断与跟进任务',

  'base.management.title': '项目管理',
  'base.management.unknownAssignee': '未知负责人',
  'base.management.tasks': '项目任务',
  'base.management.tables': '项目表格',
  'base.management.task': '任务',
  'base.management.table': '表名',
  'base.management.status': '状态',
  'base.management.assignee': '负责人',
  'base.management.due': '截止日期',
  'base.management.note': '交付或退回意见',
  'base.management.total': '记录数',
  'base.management.progress': '任务进度',
  'base.management.updated': '最近变化',
  'base.management.creator': '创建者',
  'base.management.waiting': '我的待处理任务',
  'base.management.all': '全部',
  'base.management.todo': '待办',
  'base.management.doing': '进行中',
  'base.management.review': '待审核',
  'base.management.done': '完成',
  'base.management.canceled': '取消',
  'base.management.other': '其他',
  'base.management.noTasks': '无符合条件的任务',
  'base.management.stranded.unclaimed': '无人执行',
  'base.management.stranded.undelivered': '无交付记录',
  'base.management.stranded.unclaimedHint': '此任务标为进行中，但未登记执行者。打开后可移回待办，由 Agent 重新领取。',
  'base.management.stranded.undeliveredHint': '此任务待审核，但无交付记录。打开后可退回。',

  ...GALLERY_MESSAGES_ZH,
  ...GRID_MESSAGES_ZH,
  ...FILE_LINK_MESSAGES_ZH,
  ...GENERATION_MESSAGES_ZH,
  ...COLUMN_MENU_MESSAGES_ZH,
  ...COLUMN_FORMAT_MESSAGES_ZH,
  'base.grid.generation.failureImageShapeMismatch':
    '图片尺寸形式与当前模型不匹配。请更换尺寸形式或图片模型后重试。',
  ...TASK_MESSAGES_ZH,
  ...INGEST_MESSAGES_ZH,
  'base.document.grid': '表格',
  'base.document.kanban': '看板',
  'base.document.gallery': '画廊',

  ...RECORD_DETAIL_MESSAGES_ZH,
  'base.document.linkUnavailable': '无法通过系统浏览器打开此链接。',
  'base.document.label': fileType.label,
  'base.document.create': '新建多维表格',
  'base.document.untitled': `未命名多维表格${fileType.extension}`,
  'base.document.empty': '暂无列',
  'base.grid.actions': '操作',
  'base.grid.invalidNumber': '请输入有效数字',
  'base.grid.readonlyType': '此类型的列当前无法直接编辑。',
};
const en: Record<keyof typeof zh, string> = {
  ...REVIEW_MESSAGES_EN,
  ...VIEW_TABS_MESSAGES_EN,
  'base.image.untitled': 'Untitled image',
  'base.generation.checking': 'Checking generation settings…',
  'base.management.unknownAssignee': 'Unknown assignee',
  'base.group.unavailable': 'Unavailable target',
  'base.group.untitled': 'Untitled record',
  'base.management.noTables': 'This project has no tables.',
  'base.management.noWaiting': 'No tasks need attention.',
  ...CSV_MESSAGES_EN,
  'base.grid.filter.op.due': 'Due',
  'base.document.more': 'Table actions',
  'base.document.copyName': 'Copy of {name}',
  ...BOARD_MESSAGES_EN,
  'base.creator.user': 'Me',
  'base.creator.external': 'External executor',
  'base.creator.plugin': 'Plugin',
  'base.creator.run': 'Agent',
  'base.creator.subrun': 'Subagent',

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
  'base.management.total': 'Records',
  'base.management.progress': 'Completed / total',
  'base.management.updated': 'Last updated',
  'base.management.creator': 'Created by',
  'base.management.waiting': 'My pending tasks',
  'base.management.all': 'All',
  'base.management.todo': 'To do',
  'base.management.doing': 'In progress',
  'base.management.review': 'In review',
  'base.management.done': 'Done',
  'base.management.canceled': 'Cancelled',
  'base.management.other': 'Other',
  'base.management.noTasks': 'No matching tasks',
  'base.management.stranded.unclaimed': 'No one on it',
  'base.management.stranded.undelivered': 'No delivery',
  'base.management.stranded.unclaimedHint':
    'This task is in progress, but no conversation has claimed it. Open it to move it back to To Do.',
  'base.management.stranded.undeliveredHint':
    'This task is awaiting review, but it has no delivery record. Open it to return it.',

  ...GALLERY_MESSAGES_EN,
  ...GRID_MESSAGES_EN,
  ...FILE_LINK_MESSAGES_EN,
  ...GENERATION_MESSAGES_EN,
  ...COLUMN_MENU_MESSAGES_EN,
  ...COLUMN_FORMAT_MESSAGES_EN,
  'base.grid.generation.failureImageShapeMismatch':
    'This image model does not accept the selected size format. Change the size format or image model, then retry.',
  ...TASK_MESSAGES_EN,
  ...INGEST_MESSAGES_EN,
  'base.document.grid': 'Grid',
  'base.document.kanban': 'Board',
  'base.document.gallery': 'Gallery',

  ...RECORD_DETAIL_MESSAGES_EN,
  'base.document.linkUnavailable': 'The link could not be opened in the system browser.',
  'base.document.label': 'Multidimensional table',
  'base.document.create': 'New multidimensional table',
  'base.document.untitled': `Untitled multidimensional table${fileType.extension}`,
  'base.document.empty': 'No columns',
  'base.grid.actions': 'Actions',
  'base.grid.invalidNumber': 'Enter a valid number',
  'base.grid.readonlyType': 'This type of column cannot be edited directly here.',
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

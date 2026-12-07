import { BOARD_MESSAGES_ZH, BOARD_MESSAGES_EN } from '../board/definitions/boardMessages';
import { GALLERY_MESSAGES_ZH, GALLERY_MESSAGES_EN } from '../gallery/definitions/galleryMessages';
import type { MessageCatalogContribution } from '@app/localization';
import { GRID_MESSAGES_EN, GRID_MESSAGES_ZH } from '../grid/definitions/gridMessages';
import {
  RECORD_DETAIL_MESSAGES_EN,
  RECORD_DETAIL_MESSAGES_ZH,
} from '../recordDetail/definitions/recordDetailMessages';
import manifest from '../../../../plugin.json';

// 侧栏把默认名称原样交给 Workspace，名称须带扩展名才能按文件路径访问。
const [fileType] = manifest.ownedFileTypes;

const zh = {
  ...BOARD_MESSAGES_ZH,
  ...GALLERY_MESSAGES_ZH,
  ...GRID_MESSAGES_ZH,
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
  ...BOARD_MESSAGES_EN,
  ...GALLERY_MESSAGES_EN,
  ...GRID_MESSAGES_EN,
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

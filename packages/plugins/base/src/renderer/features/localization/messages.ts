import type { MessageCatalogContribution } from '@app/localization';
import { GRID_MESSAGES_EN, GRID_MESSAGES_ZH } from '../grid/definitions/gridMessages';
import manifest from '../../../../plugin.json';

// 侧栏把默认名称原样交给 Workspace，名称须带扩展名才能按文件路径访问。
const [fileType] = manifest.ownedFileTypes;

const zh = {
  ...GRID_MESSAGES_ZH,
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
  ...GRID_MESSAGES_EN,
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

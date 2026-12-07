import type { MessageCatalogContribution } from '@app/localization';
import manifest from '../../../../plugin.json';

// 侧栏把默认名称原样交给 Workspace，名称须带扩展名才能按文件路径访问。
const [fileType] = manifest.ownedFileTypes;

const zh = {
  'base.document.label': fileType.label,
  'base.document.create': '新建多维表格',
  'base.document.untitled': `未命名多维表格${fileType.extension}`,
  'base.document.empty': '还没有列',
};
const en: Record<keyof typeof zh, string> = {
  'base.document.label': 'Multidimensional table',
  'base.document.create': 'New multidimensional table',
  'base.document.untitled': `Untitled multidimensional table${fileType.extension}`,
  'base.document.empty': 'No columns yet',
};
export const baseMessages: MessageCatalogContribution = {
  owner: manifest.id,
  catalogs: { 'zh-CN': zh, 'en-US': en },
};
export function baseText(key: keyof typeof zh) {
  return { key, fallback: zh[key] };
}

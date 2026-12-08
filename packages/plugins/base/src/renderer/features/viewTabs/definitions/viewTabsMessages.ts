import {
  defaultGridMessageTranslate,
  interpolateGridMessage,
  type GridTranslateFn,
} from '../../grid';

export const VIEW_TABS_MESSAGES_ZH = {
  'base.viewTabs.aria': '视图页签',
  'base.viewTabs.menuAria': '「{name}」视图操作',
  'base.viewTabs.rename': '重命名',
  'base.viewTabs.renamePlaceholder': '输入视图名称',
  'base.viewTabs.duplicate': '复制',
  'base.viewTabs.delete': '删除',
  'base.viewTabs.deleteConfirmTitle': '删除视图',
  'base.viewTabs.deleteConfirmMessage': '删除视图“{name}”后无法撤回，表内记录不会被删除。',
  'base.viewTabs.deleteConfirmButton': '删除视图',
  'base.viewTabs.cancel': '取消',
  'base.viewTabs.addAria': '新建视图',
  'base.viewTabs.createGrid': '表格视图',
  'base.viewTabs.createKanban': '看板视图',
  'base.viewTabs.createGallery': '画廊视图',
} as const;

export type ViewTabsMessageKey = keyof typeof VIEW_TABS_MESSAGES_ZH;

export const VIEW_TABS_MESSAGES_EN: Readonly<Record<ViewTabsMessageKey, string>> = {
  'base.viewTabs.aria': 'View tabs',
  'base.viewTabs.menuAria': 'Actions for "{name}"',
  'base.viewTabs.rename': 'Rename',
  'base.viewTabs.renamePlaceholder': 'Enter view name',
  'base.viewTabs.duplicate': 'Duplicate',
  'base.viewTabs.delete': 'Delete',
  'base.viewTabs.deleteConfirmTitle': 'Delete view',
  'base.viewTabs.deleteConfirmMessage':
    'Deleting view "{name}" cannot be undone. Records in the table will not be deleted.',
  'base.viewTabs.deleteConfirmButton': 'Delete view',
  'base.viewTabs.cancel': 'Cancel',
  'base.viewTabs.addAria': 'New view',
  'base.viewTabs.createGrid': 'Grid view',
  'base.viewTabs.createKanban': 'Board view',
  'base.viewTabs.createGallery': 'Gallery view',
};

export function formatViewTabsMessage(
  translate: GridTranslateFn | undefined,
  key: ViewTabsMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  const fromHost = translate ? translate(key) : key;
  const template = fromHost && fromHost !== key ? fromHost : VIEW_TABS_MESSAGES_ZH[key];
  return interpolateGridMessage(template, params);
}

export const defaultViewTabsTranslate: GridTranslateFn = key => {
  if (Object.prototype.hasOwnProperty.call(VIEW_TABS_MESSAGES_ZH, key)) {
    return VIEW_TABS_MESSAGES_ZH[key as ViewTabsMessageKey];
  }
  return defaultGridMessageTranslate(key);
};

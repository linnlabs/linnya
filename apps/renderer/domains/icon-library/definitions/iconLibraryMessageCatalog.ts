import type { MessageCatalogContribution } from '@app/localization';

/**
 * 选图标浮层界面文案（中英文）。
 */
export const ICON_LIBRARY_MESSAGE_FALLBACKS = {
  'iconLibrary.picker.ariaLabel': '选择图标',
  'iconLibrary.picker.sourceTabsAria': '图标来源',
  'iconLibrary.picker.tab.builtin': '图标',
  'iconLibrary.picker.tab.text': '文字',
  'iconLibrary.picker.searchPlaceholder': '搜索图标',
  'iconLibrary.picker.searchEmpty': '没有找到图标',
  'iconLibrary.picker.builtinGridAria': '图标列表',
  'iconLibrary.picker.textLabel': '头像文字',
  'iconLibrary.picker.textPlaceholder': '输入 1–2 个字或表情',
  'iconLibrary.picker.colorsAria': '选择颜色',
  'iconLibrary.picker.color.teal': '青绿',
  'iconLibrary.picker.color.blue': '蓝色',
  'iconLibrary.picker.color.violet': '紫色',
  'iconLibrary.picker.color.rose': '玫红',
  'iconLibrary.picker.color.orange': '橙色',
  'iconLibrary.picker.color.amber': '琥珀',
  'iconLibrary.picker.color.olive': '橄榄绿',
  'iconLibrary.picker.color.gray': '灰色',
} as const;

export type IconLibraryMessageKey = keyof typeof ICON_LIBRARY_MESSAGE_FALLBACKS;

const EN: Readonly<Record<IconLibraryMessageKey, string>> = {
  'iconLibrary.picker.ariaLabel': 'Choose icon',
  'iconLibrary.picker.sourceTabsAria': 'Icon source',
  'iconLibrary.picker.tab.builtin': 'Icons',
  'iconLibrary.picker.tab.text': 'Text',
  'iconLibrary.picker.searchPlaceholder': 'Search icons',
  'iconLibrary.picker.searchEmpty': 'No icons found',
  'iconLibrary.picker.builtinGridAria': 'Icons',
  'iconLibrary.picker.textLabel': 'Avatar text',
  'iconLibrary.picker.textPlaceholder': 'Enter 1–2 characters or emoji',
  'iconLibrary.picker.colorsAria': 'Choose color',
  'iconLibrary.picker.color.teal': 'Teal',
  'iconLibrary.picker.color.blue': 'Blue',
  'iconLibrary.picker.color.violet': 'Violet',
  'iconLibrary.picker.color.rose': 'Rose',
  'iconLibrary.picker.color.orange': 'Orange',
  'iconLibrary.picker.color.amber': 'Amber',
  'iconLibrary.picker.color.olive': 'Olive',
  'iconLibrary.picker.color.gray': 'Gray',
};

export const ICON_LIBRARY_MESSAGE_CATALOG: MessageCatalogContribution = {
  owner: 'domain-icon-library',
  catalogs: {
    'zh-CN': ICON_LIBRARY_MESSAGE_FALLBACKS,
    'en-US': EN,
  },
};

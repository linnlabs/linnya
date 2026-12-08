import {
  defaultGridMessageTranslate,
  interpolateGridMessage,
  type GridTranslateFn,
} from '../../grid';

export const GALLERY_MESSAGES_ZH = {
  'base.gallery.aria': '画廊视图',
  'base.gallery.coverLabel': '封面图片',
  'base.gallery.coverNone': '无封面',
  'base.gallery.coverClearAria': '取消封面图片',
  'base.gallery.cardFieldsLabel': '卡片字段',
  'base.gallery.cardFieldsCount': '卡片字段（{count}）',
  'base.gallery.emptyTable': '暂无记录',
  'base.gallery.emptyCardTitle': '未命名记录',
  'base.gallery.loadingCard': '正在读取…',
  'base.gallery.noCoverPlaceholder': '暂无图片',
  'base.gallery.imageCountBadge': '+{count}',
  'base.gallery.coverAlt': '{title} 封面图片',
  'base.gallery.moreFields': '另有 {count} 个字段',
  'base.gallery.groupLabel': '分组',
  'base.gallery.groupNone': '不分组',
  'base.gallery.groupClearAria': '取消分组',
  'base.gallery.groupToggleAria': '折叠或展开分组：{label}',
  'base.gallery.groupCount': '{count} 条',
  'base.gallery.cardMenuAria': '更多记录操作',
} as const;

export type GalleryMessageKey = keyof typeof GALLERY_MESSAGES_ZH;

export const GALLERY_MESSAGES_EN: Readonly<Record<GalleryMessageKey, string>> = {
  'base.gallery.aria': 'Gallery view',
  'base.gallery.coverLabel': 'Cover image',
  'base.gallery.coverNone': 'No cover',
  'base.gallery.coverClearAria': 'Clear cover image',
  'base.gallery.cardFieldsLabel': 'Card fields',
  'base.gallery.cardFieldsCount': 'Card fields ({count})',
  'base.gallery.emptyTable': 'No records',
  'base.gallery.emptyCardTitle': 'Untitled record',
  'base.gallery.loadingCard': 'Loading…',
  'base.gallery.noCoverPlaceholder': 'No image',
  'base.gallery.imageCountBadge': '+{count}',
  'base.gallery.coverAlt': 'Cover image for {title}',
  'base.gallery.moreFields': '+{count} more',
  'base.gallery.groupLabel': 'Grouping',
  'base.gallery.groupNone': 'None',
  'base.gallery.groupClearAria': 'Clear grouping',
  'base.gallery.groupToggleAria': 'Toggle group: {label}',
  'base.gallery.groupCount': '{count} records',
  'base.gallery.cardMenuAria': 'More record actions',
};

export function formatGalleryMessage(
  translate: GridTranslateFn | undefined,
  key: GalleryMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  const translated = translate ? translate(key) : key;
  const template = translated !== key ? translated : GALLERY_MESSAGES_ZH[key];
  return interpolateGridMessage(template, params);
}

export const defaultGalleryTranslate: GridTranslateFn = key => {
  if (Object.prototype.hasOwnProperty.call(GALLERY_MESSAGES_ZH, key)) {
    return GALLERY_MESSAGES_ZH[key as GalleryMessageKey];
  }
  return defaultGridMessageTranslate(key);
};

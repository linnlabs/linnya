import {
  defaultGridMessageTranslate,
  interpolateGridMessage,
  type GridTranslateFn,
} from '../../grid';

export const RECORD_DETAIL_MESSAGES_ZH = {
  'base.detail.aria': '记录详情',
  'base.detail.untitled': '未命名记录',
  'base.detail.position': '第 {current} / {total} 条',
  'base.detail.outOfView': '不在当前视图结果中',
  'base.detail.inTrash': '此记录已移入回收站',
  'base.detail.loading': '正在读取记录…',
  'base.detail.loadFailed': '读取记录失败：{reason}',
  'base.detail.notFound': '找不到该记录，可能已被删除。',
  'base.detail.prevAria': '上一条记录（K / ⌥↑）',
  'base.detail.nextAria': '下一条记录（J / ⌥↓）',
  'base.detail.expandFullPageAria': '展开为整页',
  'base.detail.collapseToSidebarAria': '收起为侧栏',
  'base.detail.closeAria': '关闭详情面板',
  'base.detail.fieldsSection': '字段',
  'base.detail.hiddenColumnTag': '已隐藏',
  'base.detail.hiddenFieldsToggle': '{count} 个隐藏字段',
  'base.detail.emptyFieldValue': '空',
  'base.detail.backlinksSection': '被引用',
  'base.detail.backlinksEmpty': '暂无其他记录引用此行',
  'base.detail.backlinksUnavailable': '当前数据源未提供反向引用查询',
  'base.detail.backlinksLoadFailed': '读取被引用列表失败：{reason}',
  'base.detail.backlinkFieldPrefix': '字段：{field}',
  'base.detail.backlinkCrossTableMeta': '{table} · {field}',
} as const;

export type RecordDetailMessageKey = keyof typeof RECORD_DETAIL_MESSAGES_ZH;

export const RECORD_DETAIL_MESSAGES_EN: Readonly<Record<RecordDetailMessageKey, string>> = {
  'base.detail.aria': 'Record details',
  'base.detail.untitled': 'Untitled record',
  'base.detail.position': '{current} / {total}',
  'base.detail.outOfView': 'Not in current view',
  'base.detail.inTrash': 'This record is in trash',
  'base.detail.loading': 'Loading record…',
  'base.detail.loadFailed': 'Failed to load record: {reason}',
  'base.detail.notFound': 'Record not found; it may have been deleted.',
  'base.detail.prevAria': 'Previous record (K / ⌥↑)',
  'base.detail.nextAria': 'Next record (J / ⌥↓)',
  'base.detail.expandFullPageAria': 'Expand to full page',
  'base.detail.collapseToSidebarAria': 'Return to side panel',
  'base.detail.closeAria': 'Close detail panel',
  'base.detail.fieldsSection': 'Fields',
  'base.detail.hiddenColumnTag': 'Hidden',
  'base.detail.hiddenFieldsToggle': '{count} hidden fields',
  'base.detail.emptyFieldValue': 'Empty',
  'base.detail.backlinksSection': 'Referenced by',
  'base.detail.backlinksEmpty': 'No other records reference this row',
  'base.detail.backlinksUnavailable': 'Backlinks are not available on this data source',
  'base.detail.backlinksLoadFailed': 'Failed to load references: {reason}',
  'base.detail.backlinkFieldPrefix': 'Field: {field}',
  'base.detail.backlinkCrossTableMeta': '{table} · {field}',
};

export function formatRecordDetailMessage(
  translate: GridTranslateFn | undefined,
  key: RecordDetailMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  const translated = translate ? translate(key) : key;
  const template = translated !== key ? translated : RECORD_DETAIL_MESSAGES_ZH[key];
  return interpolateGridMessage(template, params);
}

export const defaultRecordDetailTranslate: GridTranslateFn = key => {
  if (Object.prototype.hasOwnProperty.call(RECORD_DETAIL_MESSAGES_ZH, key)) {
    return RECORD_DETAIL_MESSAGES_ZH[key as RecordDetailMessageKey];
  }
  return defaultGridMessageTranslate(key);
};

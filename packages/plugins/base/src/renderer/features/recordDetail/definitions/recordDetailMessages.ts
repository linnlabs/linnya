import {
  defaultGridMessageTranslate,
  interpolateGridMessage,
  type GridTranslateFn,
} from '../../grid';

export const RECORD_DETAIL_MESSAGES_ZH = {
  'base.detail.aria': '记录详情',
  'base.detail.untitled': '未命名记录',
  'base.detail.position': '{view} · 第 {current} / {total} 条',
  'base.detail.positionNoView': '第 {current} / {total} 条',
  'base.detail.outOfView': '{view} · 不在当前结果中',
  'base.detail.outOfViewNoView': '不在当前结果中',
  'base.detail.inTrash': '此记录已移入回收站',
  'base.detail.loading': '正在读取记录…',
  'base.detail.loadFailed': '读取记录失败：{reason}',
  'base.detail.notFound': '找不到该记录，可能已被删除。',
  'base.detail.prevAria': '上一条记录（K / ⌥↑）',
  'base.detail.nextAria': '下一条记录（J / ⌥↓）',
  'base.detail.expandFullPageAria': '放大查看',
  'base.detail.collapseToSidebarAria': '还原',
  'base.detail.moreAria': '更多',
  'base.detail.closeAria': '关闭详情',
  'base.detail.editTitleAria': '编辑{field}：{title}',
  'base.detail.hiddenFieldsToggle': '{count} 个隐藏字段',
  'base.detail.offCardFieldsToggle': '{count} 个未显示在卡片上的字段',
  'base.detail.emptyFieldValue': '未填写',
  'base.detail.noFieldsHint': '这张表还没有其他列。新建列后，可以在这里逐项填写这一条记录。',
  'base.detail.noFieldsHintReadonly': '这张表还没有其他列。',
  'base.detail.addColumn': '新建列',
  'base.detail.backlinksSection': '关联到此记录',
  'base.detail.backlinksLoadFailed': '读取关联记录失败：{reason}',
  'base.detail.backlinkFieldPrefix': '字段：{field}',
  'base.detail.backlinkCrossTableMeta': '{table} · {field}',
} as const;

export type RecordDetailMessageKey = keyof typeof RECORD_DETAIL_MESSAGES_ZH;

export const RECORD_DETAIL_MESSAGES_EN: Readonly<Record<RecordDetailMessageKey, string>> = {
  'base.detail.aria': 'Record details',
  'base.detail.untitled': 'Untitled record',
  'base.detail.position': '{view} · {current} of {total}',
  'base.detail.positionNoView': '{current} of {total}',
  'base.detail.outOfView': '{view} · Not in the current results',
  'base.detail.outOfViewNoView': 'Not in the current results',
  'base.detail.inTrash': 'This record is in trash',
  'base.detail.loading': 'Loading record…',
  'base.detail.loadFailed': 'Failed to load record: {reason}',
  'base.detail.notFound': 'Record not found; it may have been deleted.',
  'base.detail.prevAria': 'Previous record (K / ⌥↑)',
  'base.detail.nextAria': 'Next record (J / ⌥↓)',
  'base.detail.expandFullPageAria': 'Enlarge',
  'base.detail.collapseToSidebarAria': 'Restore',
  'base.detail.moreAria': 'More',
  'base.detail.closeAria': 'Close details',
  'base.detail.editTitleAria': 'Edit {field}: {title}',
  'base.detail.hiddenFieldsToggle': '{count} hidden fields',
  'base.detail.offCardFieldsToggle': '{count} fields not shown on cards',
  'base.detail.emptyFieldValue': 'Empty',
  'base.detail.noFieldsHint':
    'This table has no other columns yet. Add a column to fill in this record field by field here.',
  'base.detail.noFieldsHintReadonly': 'This table has no other columns yet.',
  'base.detail.addColumn': 'Add column',
  'base.detail.backlinksSection': 'Linked to this record',
  'base.detail.backlinksLoadFailed': 'Failed to load linked records: {reason}',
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

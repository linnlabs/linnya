import {
  defaultGridMessageTranslate,
  interpolateGridMessage,
  type GridTranslateFn,
} from '../../grid';

export const BOARD_MESSAGES_ZH = {
  'base.board.aria': '看板视图',
  'base.board.groupByLabel': '分组依据',
  'base.board.cardFieldsLabel': '卡片字段',
  'base.board.cardFieldsCount': '卡片字段（{count}）',
  'base.board.emptyLane': '未设置',
  'base.board.emptyCardTitle': '未命名记录',
  'base.board.noGroupableColumn': '此表没有可用于分组的单选列或状态列。',
  'base.board.noGroupsPort': '当前无法显示看板分组。',
  'base.board.emptyLaneHint': '暂无卡片',
  'base.board.loadingCard': '正在读取…',
  'base.board.cardActionsAria': '卡片操作',
  'base.board.moveToLane': '移到「{lane}」',
  'base.board.moveConflict': '记录在移动前已被修改，卡片已回到原分组。',
  'base.board.moveFailed': '移动卡片失败，已恢复至原分组：{reason}',
  'base.board.reorderDisabledSorted': '请先清除排序，再拖动卡片调整分组内的顺序。',
  'base.board.reorderUnavailable': '当前不支持拖动卡片以调整顺序。',
  'base.board.reorderFailed': '调整顺序失败：{reason}',
  'base.board.clearNoticeAria': '关闭提示',
  'base.board.moreFields': '另有 {count} 个字段',
  'base.board.addCard': '新建记录',
  'base.board.addCardAria': '在「{lane}」分组新建记录',
  'base.board.addCardPlaceholder': '输入记录标题…',
  'base.board.addCardConfirm': '新建',
  'base.board.addCardCancel': '取消',
  'base.board.addCardFailed': '新建记录失败：{reason}',
  'base.board.collapseLaneAria': '折叠「{lane}」分组',
  'base.board.expandLaneAria': '展开「{lane}」分组',
} as const;

export type BoardMessageKey = keyof typeof BOARD_MESSAGES_ZH;

export const BOARD_MESSAGES_EN: Readonly<Record<BoardMessageKey, string>> = {
  'base.board.aria': 'Board view',
  'base.board.groupByLabel': 'Group by',
  'base.board.cardFieldsLabel': 'Card fields',
  'base.board.cardFieldsCount': 'Card fields ({count})',
  'base.board.emptyLane': 'Unset',
  'base.board.emptyCardTitle': 'Untitled record',
  'base.board.noGroupableColumn': 'This table has no single-select or status field to group by.',
  'base.board.noGroupsPort': 'Board groups cannot be displayed here.',
  'base.board.emptyLaneHint': 'No cards',
  'base.board.loadingCard': 'Loading…',
  'base.board.cardActionsAria': 'Card actions',
  'base.board.moveToLane': 'Move to "{lane}"',
  'base.board.moveConflict':
    'The record changed before it could be moved. The card returned to its original group.',
  'base.board.moveFailed': 'The card could not be moved and returned to its original group: {reason}',
  'base.board.reorderDisabledSorted':
    'Clear sorting before dragging cards to reorder them within a group.',
  'base.board.reorderUnavailable': 'Drag reordering of cards is unavailable here.',
  'base.board.reorderFailed': 'Failed to reorder card: {reason}',
  'base.board.clearNoticeAria': 'Dismiss notice',
  'base.board.moreFields': '+{count} more',
  'base.board.addCard': 'New record',
  'base.board.addCardAria': 'New record in “{lane}”',
  'base.board.addCardPlaceholder': 'Enter record title…',
  'base.board.addCardConfirm': 'Create',
  'base.board.addCardCancel': 'Cancel',
  'base.board.addCardFailed': 'The record could not be created: {reason}',
  'base.board.collapseLaneAria': 'Collapse group “{lane}”',
  'base.board.expandLaneAria': 'Expand group “{lane}”',
};

export function formatBoardMessage(
  translate: GridTranslateFn | undefined,
  key: BoardMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  const translated = translate ? translate(key) : key;
  const template = translated !== key ? translated : BOARD_MESSAGES_ZH[key];
  return interpolateGridMessage(template, params);
}

export const defaultBoardTranslate: GridTranslateFn = key => {
  if (Object.prototype.hasOwnProperty.call(BOARD_MESSAGES_ZH, key)) {
    return BOARD_MESSAGES_ZH[key as BoardMessageKey];
  }
  return defaultGridMessageTranslate(key);
};

import {
  defaultGridMessageTranslate,
  interpolateGridMessage,
  type GridTranslateFn,
} from '../../grid';

export const BOARD_MESSAGES_ZH = {
  'base.board.aria': '看板视图',
  'base.board.groupByLabel': '分列字段',
  'base.board.cardFieldsLabel': '卡片字段',
  'base.board.cardFieldsCount': '卡片字段（{count}）',
  'base.board.emptyLane': '未设置',
  'base.board.emptyCardTitle': '未命名记录',
  'base.board.noGroupableColumn': '当前表没有可用于看板分列的单选或状态列',
  'base.board.noGroupsPort': '当前数据源未提供分组窗口接口',
  'base.board.emptyLaneHint': '暂无卡片',
  'base.board.loadingCard': '正在读取…',
  'base.board.cardActionsAria': '卡片操作',
  'base.board.moveToLane': '移到「{lane}」',
  'base.board.openDetail': '展开详情',
  'base.board.moveConflict': '版本冲突，卡片已回到原列：{reason}',
  'base.board.moveFailed': '移动卡片失败，已回到原列：{reason}',
  'base.board.reorderDisabledSorted': '当前视图已设置排序，无法拖动调整列内手动顺序',
  'base.board.reorderUnavailable': '当前数据源不支持手动调整卡片顺序',
  'base.board.reorderFailed': '调整顺序失败：{reason}',
  'base.board.clearNoticeAria': '关闭提示',
  'base.board.moreFields': '还有 {count} 项',
  'base.board.addCard': '新建',
  'base.board.addCardAria': '在「{lane}」列新建卡片',
  'base.board.addCardPlaceholder': '输入卡片标题…',
  'base.board.addCardConfirm': '创建',
  'base.board.addCardCancel': '取消',
  'base.board.addCardFailed': '新建卡片失败：{reason}',
  'base.board.collapseLaneAria': '折叠「{lane}」列',
  'base.board.expandLaneAria': '展开「{lane}」列',
} as const;

export type BoardMessageKey = keyof typeof BOARD_MESSAGES_ZH;

export const BOARD_MESSAGES_EN: Readonly<Record<BoardMessageKey, string>> = {
  'base.board.aria': 'Board view',
  'base.board.groupByLabel': 'Group column',
  'base.board.cardFieldsLabel': 'Card fields',
  'base.board.cardFieldsCount': 'Card fields ({count})',
  'base.board.emptyLane': 'Unset',
  'base.board.emptyCardTitle': 'Untitled record',
  'base.board.noGroupableColumn': 'No select or status column is available for board grouping',
  'base.board.noGroupsPort': 'Current data source does not expose grouped windows',
  'base.board.emptyLaneHint': 'No cards',
  'base.board.loadingCard': 'Loading…',
  'base.board.cardActionsAria': 'Card actions',
  'base.board.moveToLane': 'Move to "{lane}"',
  'base.board.openDetail': 'Open details',
  'base.board.moveConflict': 'Version conflict; card returned to original lane: {reason}',
  'base.board.moveFailed': 'Failed to move card; returned to original lane: {reason}',
  'base.board.reorderDisabledSorted':
    'Manual reordering within a lane is disabled while view sorting is active',
  'base.board.reorderUnavailable': 'Current data source does not support manual card reordering',
  'base.board.reorderFailed': 'Failed to reorder card: {reason}',
  'base.board.clearNoticeAria': 'Dismiss notice',
  'base.board.moreFields': '+{count} more',
  'base.board.addCard': 'New',
  'base.board.addCardAria': 'New card in "{lane}"',
  'base.board.addCardPlaceholder': 'Card title…',
  'base.board.addCardConfirm': 'Create',
  'base.board.addCardCancel': 'Cancel',
  'base.board.addCardFailed': 'Failed to create card: {reason}',
  'base.board.collapseLaneAria': 'Collapse column "{lane}"',
  'base.board.expandLaneAria': 'Expand column "{lane}"',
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

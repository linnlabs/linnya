export {
  BOARD_MESSAGES_EN,
  BOARD_MESSAGES_ZH,
  defaultBoardTranslate,
  formatBoardMessage,
} from './definitions/boardMessages';
export type { BoardMessageKey } from './definitions/boardMessages';
export type {
  BaseBoardCardFocusTarget,
  BaseBoardConfigChange,
  BaseBoardDragState,
  BaseBoardExposedHandle,
  BaseBoardLane,
  BaseBoardLaneMetrics,
  BaseBoardSelectableColumn,
} from './definitions/boardTypes';
export {
  BOARD_CARD_GAP_PX,
  buildBoardLanes,
  computeBoardCardSlotPitch,
  computeBoardIntraLaneAfterRowId,
  isBoardGroupableColumn,
  listBoardGroupableColumns,
  resolveBoardCardColumns,
  resolveBoardGroupColumn,
} from './functions/boardModel';
export { useBoardDrag } from './orchestration/useBoardDrag';
export { useBoardRuntime } from './orchestration/useBoardRuntime';
export { default as BaseBoardView } from './ui/BaseBoardView.vue';

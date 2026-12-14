export {
  RECORD_DETAIL_MESSAGES_EN,
  RECORD_DETAIL_MESSAGES_ZH,
  defaultRecordDetailTranslate,
  formatRecordDetailMessage,
} from './definitions/recordDetailMessages';
export type { RecordDetailMessageKey } from './definitions/recordDetailMessages';
export type {
  BaseRecordDetailBacklinkItem,
  BaseRecordDetailBacklinkSource,
  BaseRecordDetailFieldEntry,
  BaseRecordDetailLoadResult,
  BaseRecordDetailNavigationState,
  BaseRecordDetailPreload,
} from './definitions/recordDetailTypes';
export {
  mergeAllDetailColumns,
  resolveBacklinkFieldLabel,
  splitDetailTitleAndFields,
} from './functions/recordDetailFields';
export { readRecordDetail } from './orchestration/readRecordDetail';
export type { ReadRecordDetailOptions } from './orchestration/readRecordDetail';
export { useRecordDetail } from './orchestration/useRecordDetail';
export type { UseRecordDetailOptions } from './orchestration/useRecordDetail';
export {
  DETAIL_PRELOAD_FALLBACK_MS,
  useRecordDetailOpen,
} from './orchestration/useRecordDetailOpen';
export type { UseRecordDetailOpenOptions } from './orchestration/useRecordDetailOpen';
export { default as BaseRecordDetailPanel } from './ui/BaseRecordDetailPanel.vue';

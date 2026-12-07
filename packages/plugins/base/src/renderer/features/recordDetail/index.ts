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
  BaseRecordDetailNavigationState,
} from './definitions/recordDetailTypes';
export {
  mergeAllDetailColumns,
  resolveBacklinkFieldLabel,
  splitDetailTitleAndFields,
} from './functions/recordDetailFields';
export { useRecordDetail } from './orchestration/useRecordDetail';
export type { UseRecordDetailOptions } from './orchestration/useRecordDetail';
export { default as BaseRecordDetailPanel } from './ui/BaseRecordDetailPanel.vue';

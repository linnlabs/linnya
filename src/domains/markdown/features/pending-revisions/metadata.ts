/** 文档引用在存储层恢复；只暴露元数据读取，避免经提交服务反向加载存储层。 */
export { declaresPendingReferenceBindings, parsePendingMetadata } from './functions/pendingRevisionApplyRules';
export {
  extractPendingCitationHydration,
  extractPendingCitationLinkHydration,
} from './functions/admitPendingCitationHydration';

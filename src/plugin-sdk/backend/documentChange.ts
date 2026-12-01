/**
 * 行动账本登记口的类型门面：插件命令与插件界面请求共用同一种登记合同，运行时由 Host 在各入口注入，
 * 本模块没有运行时导出。
 */
export type {
  BackendPluginDocumentChange,
  BackendPluginDocumentChangeRecorder,
} from '@linnya/plugin-host-contract/backend/documentChange';

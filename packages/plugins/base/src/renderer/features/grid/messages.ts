// 文案定义也由其他视图使用，独立入口避免加载网格组件与 IPC 装配。
export {
  defaultGridMessageTranslate,
  interpolateGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from './definitions/gridMessages';

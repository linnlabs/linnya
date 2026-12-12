// 独立进程使用同一份测量服务，但不能加载根入口按环境装配的浏览器适配器。
export {
  DEFAULT_TEXT_MEASURE_LINE_HEIGHT_MULTIPLIER,
  defaultTextMeasureService,
  emuToInches,
} from '@linnya/text-measurement-core';
export {
  createSystemTextMeasurementRuntime,
  type SystemTextMeasurementRuntime,
} from './infrastructure/system/createSystemTextMeasurementRuntime.js';

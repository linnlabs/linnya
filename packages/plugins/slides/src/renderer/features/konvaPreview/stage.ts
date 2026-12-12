/** 舞台的调度依赖只在前台加载，离屏栅格 Worker 通过 index 复用绘制能力。 */
export {
  useKonvaRasterScale,
  type KonvaRasterScaleController,
  type KonvaRasterScaleOptions,
} from './orchestration/useKonvaRasterScale';
export {
  useKonvaStage,
  type KonvaStageOptions,
} from './orchestration/useKonvaStage';

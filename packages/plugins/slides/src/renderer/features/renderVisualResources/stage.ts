/** 舞台的调度依赖只在前台加载，离屏栅格 Worker 通过 index 复用绘制能力。 */
export {
  useReadySlideVisualResources,
  type ReadySlideVisualResourcesController,
  type UseReadySlideVisualResourcesOptions,
} from './orchestration/useReadySlideVisualResources';

import { onBrowserIdle } from '@linnya/renderer-ui';
import {
  computed,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
  type ShallowRef,
} from 'vue';
import type { SlideRenderModel } from '../../../types/render';
import { logSlidesVerbose, warnSlides } from '../../../shared/diagnosticLogging';
import type { SlideChartResourceMap } from '../../renderChartResources';
import type { SlideImageDisplay, SlideImageResourceMap } from '../../renderImageResources';
import type { ReadySlideVisualFrame } from '../definitions/slideVisualResources';
import { loadSlideVisualResources } from './loadSlideVisualResources';

const EMPTY_IMAGE_RESOURCES: SlideImageResourceMap = new Map();
const EMPTY_CHART_RESOURCES: SlideChartResourceMap = new Map();

export interface ReadySlideVisualResourcesController {
  displayedSlide: ComputedRef<SlideRenderModel | null>;
  imageResources: ComputedRef<SlideImageResourceMap>;
  chartResources: ComputedRef<SlideChartResourceMap>;
  preparing: ShallowRef<boolean>;
  preparationFailed: ShallowRef<boolean>;
}

export interface UseReadySlideVisualResourcesOptions {
  targetSlide: Readonly<Ref<SlideRenderModel | null>>;
  display?: Readonly<Ref<SlideImageDisplay | undefined>>;
  allSlides: Readonly<Ref<readonly SlideRenderModel[]>>;
  loadResources?: typeof loadSlideVisualResources;
  prewarmAdjacent?: boolean;
  schedulePrewarm?: typeof onBrowserIdle;
}

/**
 * 目标页图片和图表全部成功或明确失败后，一次替换完整视觉帧。
 * 快速切页时 AbortSignal 只取消旧消费者的提交资格，共享缓存中的工作继续服务其他消费者。
 */
export function useReadySlideVisualResources(
  options: UseReadySlideVisualResourcesOptions,
): ReadySlideVisualResourcesController {
  const loadResources = options.loadResources ?? loadSlideVisualResources;
  const frame = shallowRef<ReadySlideVisualFrame | null>(null);
  const preparing = shallowRef(false);
  const preparationFailed = shallowRef(false);

  watch(
    [options.targetSlide, () => options.display?.value] as const,
    ([slide, display], _previous, onCleanup) => {
      if (!slide) {
        frame.value = null;
        preparing.value = false;
        preparationFailed.value = false;
        return;
      }

      const startedAt = performance.now();
      const controller = new AbortController();
      // 页面、显示档位变化或视图卸载时，同时撤销当前消费者与尚未开始的邻页预热。
      onCleanup(() => controller.abort());
      preparing.value = true;
      preparationFailed.value = false;
      void loadResources(slide, {
        // 同页放大时完整保留上一帧，高清解码失败也不能用空图覆盖低档。
        failureMode: frame.value?.slide === slide ? 'reject' : 'omit',
        display,
        signal: controller.signal,
      }).then((resources) => {
        if (controller.signal.aborted) return;
        logSlidesVerbose('RenderVisualResources', 'frame resources ready', { slideId: slide.slideId,
          elapsedMs: performance.now() - startedAt, images: resources.imageResources.size, charts: resources.chartResources.size });
        frame.value = { slide, ...resources };
        preparing.value = false;
        preparationFailed.value = false;
        if (options.prewarmAdjacent !== false) {
          const schedule = options.schedulePrewarm ?? onBrowserIdle;
          const cancelPrewarm = schedule(() =>
            prewarmAdjacentSlides(slide, options.allSlides.value, loadResources, display)
          );
          onCleanup(cancelPrewarm);
        }
      }).catch((error: unknown) => {
        if (controller.signal.aborted) return;
        preparing.value = false;
        preparationFailed.value = frame.value?.slide !== slide;
        warnSlides('RenderVisualResources', '准备页面视觉资源失败', {
          slideId: slide.slideId,
          error,
        });
      });
    },
    { immediate: true, flush: 'sync' },
  );

  return {
    displayedSlide: computed(() => frame.value?.slide ?? null),
    imageResources: computed(() => frame.value?.imageResources ?? EMPTY_IMAGE_RESOURCES),
    chartResources: computed(() => frame.value?.chartResources ?? EMPTY_CHART_RESOURCES),
    preparing,
    preparationFailed,
  };
}

function prewarmAdjacentSlides(
  currentSlide: SlideRenderModel,
  slides: readonly SlideRenderModel[],
  loadResources: typeof loadSlideVisualResources,
  display?: SlideImageDisplay,
): void {
  const adjacentSlides = [
    slides[currentSlide.index - 1],
    slides[currentSlide.index + 1],
  ].filter((slide): slide is SlideRenderModel => slide !== undefined);

  for (const slide of adjacentSlides) {
    void loadResources(slide, { failureMode: 'omit', display }).catch((error: unknown) => {
      warnSlides('RenderVisualResources', '预热相邻页面视觉资源失败', {
        slideId: slide.slideId,
        error,
      });
    });
  }
}

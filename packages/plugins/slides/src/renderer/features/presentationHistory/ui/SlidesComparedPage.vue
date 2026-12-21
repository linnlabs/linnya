<template>
  <span
    ref="frame"
    class="slides-compared-page"
    :style="{ '--slide-ratio': slideSize.width / slideSize.height }"
  >
    <canvas
      v-show="phase === 'ready'"
      ref="canvas"
    />
    <span
      v-if="phase === 'failed'"
      class="slides-compared-page__failed"
      role="alert"
    >{{ failedText }}</span>
    <template v-if="phase === 'ready'">
      <span
        v-for="(mark, index) in page.marks"
        :key="index"
        class="slides-compared-page__mark"
        :style="markStyle(mark)"
      />
    </template>
  </span>
</template>
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import type { RenderSlideSize } from '@plugin/slides/shared/renderModel';
import type {
  PresentationComparedPage,
  PresentationComparisonMark,
} from '@plugin/slides/shared/presentationVersionComparison';
import { createThumbnailRasterRequest } from '../../slideRasterization';
import type { PageRenderer } from '../orchestration/createSerialPageRenderer';

/** 对比里的一页画面和改动位置。进入视野附近才画，离远了就释放，长文稿不会攒下几十张位图。 */
const props = defineProps<{
  page: PresentationComparedPage;
  slideSize: RenderSlideSize;
  render: PageRenderer;
  failedText: string;
}>();

const frame = ref<HTMLElement | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
const phase = ref<'idle' | 'ready' | 'failed'>('idle');
let abort: AbortController | null = null;
let observer: IntersectionObserver | null = null;

async function draw(widthPx: number): Promise<void> {
  const job = new AbortController();
  abort = job;
  try {
    const bitmap = await props.render(
      createThumbnailRasterRequest(props.page.slide, props.slideSize, widthPx, window.devicePixelRatio || 1),
      job.signal,
    );
    const element = canvas.value;
    if (!job.signal.aborted && element) {
      element.width = bitmap.width;
      element.height = bitmap.height;
      element.getContext('2d')?.drawImage(bitmap, 0, 0);
      phase.value = 'ready';
    }
    bitmap.close();
  } catch (error) {
    if (job.signal.aborted) return;
    console.warn('[Slides/VersionComparison] Page raster failed', error);
    phase.value = 'failed';
  }
}

function release(): void {
  abort?.abort();
  abort = null;
  if (canvas.value) canvas.value.width = canvas.value.height = 0;
  phase.value = 'idle';
}

function markStyle(mark: PresentationComparisonMark): Record<string, string> {
  const { width, height } = props.slideSize;
  return {
    left: `${(mark.x / width) * 100}%`,
    top: `${(mark.y / height) * 100}%`,
    width: `${(mark.w / width) * 100}%`,
    height: `${(mark.h / height) * 100}%`,
    ...(mark.rotate ? { transform: `rotate(${mark.rotate}deg)` } : {}),
  };
}

onMounted(() => {
  if (!frame.value) return;
  observer = new IntersectionObserver(entries => {
    const entry = entries[entries.length - 1];
    if (!entry.isIntersecting) release();
    else if (abort === null) void draw(entry.boundingClientRect.width);
  }, { rootMargin: '400px 0px' });
  observer.observe(frame.value);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  release();
});
</script>

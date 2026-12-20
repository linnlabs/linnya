<!--
  只读文档缩略图：复用 document-preview 真实表面缩小展示。
  进入视口才挂载读取，卸载时释放；内容不可聚焦、不可点，读取失败时显示文档类型图标和标题。
-->
<template>
  <div ref="frame" class="document-preview-thumb" aria-hidden="true">
    <div v-if="showFallback" class="document-preview-thumb__fallback">
      <component :is="typeIcon" class="document-preview-thumb__fallback-icon" />
      <span class="document-preview-thumb__fallback-title">{{ title }}</span>
    </div>
    <div
      v-show="!showFallback"
      class="document-preview-thumb__stage"
      :style="stageStyle"
      inert
    >
      <div ref="viewport" class="document-preview-thumb__viewport" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { DOCUMENT_PREVIEW_LAYOUT } from '@linnya/document-preview';
import { RENDERER_UI_THEME_ATTRIBUTE } from '@linnya/renderer-ui/theme';
import { useLocalization } from '@app/localization';
import { readDocumentTypeIcon } from '@/app/plugins/documentTypePresentation';
import { DOCUMENT_PREVIEW_READ_PORTS_KEY } from '../definitions/documentPreview';
import { createDocumentPreviewController } from '../orchestration/createDocumentPreviewController';
import { documentPreviewImageStore } from '../orchestration/createDocumentPreviewImageStore';
import { createReadonlyDocumentSurface } from '../orchestration/createReadonlyDocumentSurface';

const props = withDefaults(defineProps<{
  readonly projectId: string;
  readonly documentId: string;
  readonly title: string;
  readonly documentType: string;
  /** 内部排版宽度（px），缩放铺满 16:10 缩略图框。 */
  readonly virtualWidthPx?: number;
}>(), {
  virtualWidthPx: 320,
});

const { currentLocale } = useLocalization();
const readPorts = inject(DOCUMENT_PREVIEW_READ_PORTS_KEY, undefined);
const frame = ref<HTMLElement | null>(null);
const viewport = ref<HTMLElement | null>(null);
const entered = ref(false);
const measuredWidth = ref(0);
const theme = ref<'light' | 'dark'>('light');
const failed = ref(false);
const hasRendered = ref(false);

const typeIcon = computed(() => readDocumentTypeIcon(props.documentType));

const virtualHeightPx = computed(() => Math.round((props.virtualWidthPx * 10) / 16));
const scale = computed(() => {
  if (measuredWidth.value <= 0 || props.virtualWidthPx <= 0) return 1;
  return measuredWidth.value / props.virtualWidthPx;
});
const stageStyle = computed(() => ({
  width: `${props.virtualWidthPx}px`,
  height: `${virtualHeightPx.value}px`,
  transform: `scale(${scale.value})`,
}));

let controller: ReturnType<typeof createDocumentPreviewController> | null = null;
let stopTargetWatch: (() => void) | null = null;
let stopRenderWatch: (() => void) | null = null;
let intersection: IntersectionObserver | undefined;
let resize: ResizeObserver | undefined;
let appearance: MutationObserver | undefined;

const surface = createReadonlyDocumentSurface({
  element: () => viewport.value,
  ready: () => {
    hasRendered.value = true;
    failed.value = false;
  },
  report: error => {
    console.warn('[document-preview] thumbnail presentation failed', error);
    failed.value = true;
  },
});

const showFallback = computed(() => {
  if (failed.value || surface.phase.value === 'failed') return true;
  if (!entered.value) return true;
  return !hasRendered.value;
});

function startLoading(): void {
  if (controller) return;
  const activeController = createDocumentPreviewController(
    () => ({ projectId: props.projectId, documentId: props.documentId }),
    () => props.projectId,
    readPorts
  );
  controller = activeController;

  stopTargetWatch = watch(
    () => [props.projectId, props.documentId] as const,
    () => {
      failed.value = false;
      hasRendered.value = false;
      void activeController.refresh();
    },
    { immediate: true }
  );

  stopRenderWatch = watch(
    [
      activeController.result,
      activeController.error,
      theme,
      currentLocale,
      () => props.virtualWidthPx,
    ],
    () => {
      if (activeController.error.value) {
        surface.clear();
        failed.value = true;
        return;
      }
      const identity = activeController.result.value;
      if (!identity) {
        surface.clear();
        return;
      }
      const { preview } = identity;
      const usable = preview.status === 'ready'
        || Boolean(preview.content?.image)
        || Boolean(preview.content?.summary?.trim());
      if (!usable) {
        surface.clear();
        failed.value = true;
        return;
      }
      failed.value = false;
      void surface.render(
        {
          preview: {
            ...preview,
            title: props.title,
          },
          hideTitle: true,
          widthPx: props.virtualWidthPx,
          maxHeight: virtualHeightPx.value + DOCUMENT_PREVIEW_LAYOUT.titleHeight + DOCUMENT_PREVIEW_LAYOUT.titleGap,
          fitContentHeight: false,
          theme: theme.value,
          locale: currentLocale.value,
          icon: identity.presentation.nodeType
            ? readDocumentTypeIcon(identity.presentation.nodeType)
            : null,
          referenceTypeIcon: readDocumentTypeIcon,
          images: {
            scale: globalThis.devicePixelRatio ?? 1,
            acquire: request =>
              documentPreviewImageStore.acquire({
                ...identity.target,
                source: request.source,
                maxEdgePx: request.maxEdgePx,
              }),
          },
          externalBody: false,
        },
        () => activeController.isCurrent(identity)
      );
    },
    { flush: 'post' }
  );
}

onMounted(() => {
  const root = document.documentElement;
  const readTheme = () => {
    theme.value = root.getAttribute(RENDERER_UI_THEME_ATTRIBUTE) === 'dark' ? 'dark' : 'light';
  };
  readTheme();
  appearance = new MutationObserver(readTheme);
  appearance.observe(root, { attributes: true, attributeFilter: [RENDERER_UI_THEME_ATTRIBUTE] });

  if (typeof ResizeObserver !== 'undefined' && frame.value) {
    measuredWidth.value = frame.value.getBoundingClientRect().width;
    resize = new ResizeObserver(entries => {
      const entry = entries[0];
      if (entry) measuredWidth.value = entry.contentRect.width;
    });
    resize.observe(frame.value);
  }

  if (typeof IntersectionObserver !== 'undefined' && frame.value) {
    intersection = new IntersectionObserver(
      entries => {
        if (!entries.some(entry => entry.isIntersecting)) return;
        entered.value = true;
        intersection?.disconnect();
        intersection = undefined;
        startLoading();
      },
      { rootMargin: '120px' }
    );
    intersection.observe(frame.value);
  } else {
    entered.value = true;
    startLoading();
  }
});

onBeforeUnmount(() => {
  intersection?.disconnect();
  resize?.disconnect();
  appearance?.disconnect();
  stopTargetWatch?.();
  stopRenderWatch?.();
  surface.clear();
  controller?.dispose();
  controller = null;
});
</script>

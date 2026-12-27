<!-- packages/renderer-ui/src/features/selection/ui/SegmentedTabs.vue -->
<template>
  <div
    ref="listRef"
    class="segmented-tabs"
    :class="{ 'linnya-ui-is-indicator-ready': isIndicatorReady, 'segmented-tabs--page': size === 'page' }"
    :style="indicatorStyle"
    role="tablist"
    :aria-label="resolvedAriaLabel"
  >
    <button
      v-for="tab in tabs"
      :key="tab.id"
      class="segmented-tabs__button"
      :class="{ 'linnya-ui-is-active': tab.id === modelValue }"
      type="button"
      role="tab"
      :aria-selected="tab.id === modelValue"
      :disabled="tab.disabled"
      @click="selectTab(tab.id)"
    >
      <span>{{ tab.label }}</span>
      <span v-if="tab.count !== undefined" class="segmented-tabs__count">
        {{ tab.count }}
      </span>
    </button>
    <span class="segmented-tabs__indicator" aria-hidden="true" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useSharedComponentLocalization } from '@linnya/renderer-ui/localization';
import type { SegmentedTabItem } from '../definitions/segmentedTabItem';
import { onNextPaint } from '../../scheduling';

/**
 * 页签：下划线表示“现在看的是这一页”，点了之后下面换成另一页内容或另一份清单。
 * 不用来选设置或显示方式——那是从几个值里挑一个，用同目录的 OptionGroup。
 */
const props = withDefaults(defineProps<{
  modelValue: string;
  tabs: readonly SegmentedTabItem[];
  ariaLabel?: string;
  size?: 'default' | 'page';
}>(), {
  ariaLabel: '',
  size: 'default',
});

const emit = defineEmits<{
  (event: 'update:modelValue', value: string): void;
}>();
const { sharedComponentMessage } = useSharedComponentLocalization();

const resolvedAriaLabel = computed(() => (
  props.ariaLabel || sharedComponentMessage('shared.segmentedTabs.ariaLabel')
));

// 指示器只有一根，在页签之间滑动；位置按激活页签的实际排版量取，字体、数量或语言变化时重新量。
const listRef = ref<HTMLElement | null>(null);
const indicatorOffset = ref(0);
const indicatorWidth = ref(0);
// 首次量出位置前不显示指示器，也不播放滑动，避免它从 0 位置滑进来。
const isIndicatorReady = ref(false);
let resizeObserver: ResizeObserver | null = null;

const indicatorStyle = computed(() => ({
  '--segmented-tabs-indicator-x': `${indicatorOffset.value}px`,
  '--segmented-tabs-indicator-width': indicatorWidth.value,
}));

function measureIndicator(): void {
  const button = listRef.value?.querySelector<HTMLElement>('.segmented-tabs__button.linnya-ui-is-active');
  if (button === null || button === undefined) {
    indicatorWidth.value = 0;
    return;
  }
  indicatorOffset.value = button.offsetLeft;
  indicatorWidth.value = button.offsetWidth;
}

function observeButtons(): void {
  if (resizeObserver === null) return;
  resizeObserver.disconnect();
  listRef.value?.querySelectorAll('.segmented-tabs__button').forEach(button => resizeObserver?.observe(button));
}

let cancelIndicatorReady: (() => void) | null = null;

onMounted(() => {
  measureIndicator();
  // 首次位置画到屏幕上之后才开启滑动，让它直接落定。只等一帧时，位置和过渡可能在同一次样式计算里
  // 一起生效，会不会从 0 滑过来取决于此前碰巧有没有别处读过布局；等画完再开，不靠这种巧合。
  void nextTick(() => {
    cancelIndicatorReady = onNextPaint(() => {
      cancelIndicatorReady = null;
      isIndicatorReady.value = true;
    });
  });
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(measureIndicator);
    observeButtons();
  }
});

onBeforeUnmount(() => {
  cancelIndicatorReady?.();
  resizeObserver?.disconnect();
  resizeObserver = null;
});

watch(() => [props.modelValue, props.tabs, props.size], () => {
  void nextTick(() => {
    measureIndicator();
    observeButtons();
  });
}, { deep: true });

function selectTab(tabId: string): void {
  if (tabId === props.modelValue) {
    return;
  }
  emit('update:modelValue', tabId);
}
</script>

<!-- 时间轴标记点的摘要提示：贴着标记点左右弹出，箭头指回标记点。 -->
<template>
  <div
    ref="tooltipRef"
    class="timeline-tooltip visible"
    :class="`placement-${side}`"
    :style="tooltipStyle"
    role="tooltip"
  >
    {{ text }}
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { rendererUiOverlayLayer, useAnchoredPosition } from '@linnya/renderer-ui';

interface Props {
  text: string;
  /** 悬停中的标记点；提示跟着它定位。 */
  anchor: HTMLElement;
}

const props = defineProps<Props>();

const tooltipRef = ref<HTMLElement | null>(null);
// 默认放右边，右边放不下（时间轴贴着对话区右沿时常见）由共享定位翻到左边；箭头按实际落下的一侧画。
// 12px 给箭头留位置；纵向居中对齐标记点，箭头画在提示的竖直中线上。
const { style: anchoredStyle, side } = useAnchoredPosition({
  anchor: () => props.anchor,
  floating: tooltipRef,
  open: true,
  placement: { side: 'right', align: 'center', gap: 12 },
});
const tooltipStyle = computed(() => ({ ...anchoredStyle.value, zIndex: rendererUiOverlayLayer('tooltip') }));
</script>

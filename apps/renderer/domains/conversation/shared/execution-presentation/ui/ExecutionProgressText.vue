<template>
  <span :class="rootClass">
    <slot />
    <span
      v-if="shimmerText !== null"
      class="execution-progress-text__shimmer"
      aria-hidden="true"
    >
      <span
        class="execution-progress-text__shimmer-mask"
        :data-shimmer-text="shimmerText"
      />
    </span>
  </span>
</template>

<script setup lang="ts">
import { Comment, Fragment, Text, computed, isVNode, useSlots, type VNode } from 'vue';
import type { ToolActivityTextEffect } from '@linnya/plugin-host-contract/renderer/executionPresentation';
import './ExecutionProgressText.css';

// 纯视觉组件；调用方传入公共活动态的派生结果，不在这里解释工具或 run 状态。
const props = withDefaults(defineProps<{ active: boolean; effect?: ToolActivityTextEffect }>(), {
  effect: 'shimmer',
});

const slots = useSlots();

function extractPlainSlotText(nodes: readonly unknown[]): string | null {
  let text = '';
  for (const node of nodes) {
    if (typeof node === 'string') {
      text += node;
      continue;
    }
    if (!isVNode(node)) return null;
    if (node.type === Comment) continue;
    if (node.type === Text) {
      text += typeof node.children === 'string' ? node.children : '';
      continue;
    }
    if (node.type === Fragment && Array.isArray(node.children)) {
      const nested = extractPlainSlotText(node.children);
      if (nested === null) return null;
      text += nested;
      continue;
    }
    return null;
  }
  return text;
}

const isShimmerActive = computed(() => props.active && props.effect === 'shimmer');

const shimmerText = computed<string | null>(() => {
  if (!isShimmerActive.value) return null;
  const nodes: readonly VNode[] | undefined = slots.default?.();
  if (!nodes || nodes.length === 0) return null;
  const extracted = extractPlainSlotText(nodes);
  if (extracted === null || extracted.trim().length === 0) return null;
  return extracted.trim();
});

const rootClass = computed(() => {
  if (!props.active || props.effect === 'none') return undefined;
  if (props.effect === 'shimmer' && shimmerText.value !== null) {
    return ['execution-progress-text--shimmer', 'execution-progress-text--composited'];
  }
  return `execution-progress-text--${props.effect}`;
});
</script>

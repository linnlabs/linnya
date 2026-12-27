<!-- 内置头像图形只画 SVG：stroke 笔圆头描边，fill 笔按奇偶规则填充，颜色跟随 currentColor。 -->
<template>
  <svg viewBox="2 2 20 20" aria-hidden="true">
    <template v-for="(part, index) in glyph" :key="index">
      <path
        v-if="part[0] === 'stroke'"
        :d="part[1]"
        fill="none"
        stroke="currentColor"
        stroke-width="1"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        v-else
        :d="part[1]"
        fill="currentColor"
        fill-rule="evenodd"
      />
    </template>
  </svg>
</template>

<script setup lang="ts">
import type { AgentIconGlyph } from '../definitions/agentIconGlyphs';

defineProps<{
  readonly glyph: AgentIconGlyph;
}>();
</script>

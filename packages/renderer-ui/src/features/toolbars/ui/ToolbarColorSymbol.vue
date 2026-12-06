<template>
  <span
    class="linnya-toolbar-color-button__symbol"
    aria-hidden="true"
  >
    <template v-if="kind === 'text'">A</template>
    <EditIcon
      v-else
      class="linnya-toolbar-color-button__icon"
    />
    <span
      class="linnya-toolbar-color-button__indicator"
      :style="{ backgroundColor: color }"
    />
  </span>
</template>

<script setup lang="ts">
import { EditIcon } from '../../../icons';
import type { ToolbarColorSymbolProps } from '../definitions/toolbar';

/**
 * 颜色入口的图形：文字色是 A，背景色是笔，下面一条当前色。
 * 单独成件是因为颜色入口有两种按钮：直接动作用 ToolbarColorButton，点开色板的放进 ToolbarMenuButton，图形保持同一个。
 */
defineProps<ToolbarColorSymbolProps>();
</script>

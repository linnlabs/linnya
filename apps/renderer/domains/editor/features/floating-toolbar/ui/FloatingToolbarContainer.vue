<template>
  <FloatingToolbar ref="toolbarRef" :show="isOpen" :position="position" data-editor-floating-toolbar @mousedown.prevent>
    <template v-for="item in items" :key="item.id">
      <ToolbarGroup v-if="item.items">
        <component
          v-for="button in item.items"
          :key="button.id"
          :is="button.component"
          v-bind="button.props"
        />
      </ToolbarGroup>
      <component v-else :is="item.component" v-bind="item.props" />
    </template>
  </FloatingToolbar>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import '../styles/FloatingToolbar.css';
import '../styles/TextSelectionToolbar.css';
import { floatingToolbarService } from '../service';
import { FloatingToolbar, ToolbarGroup } from '@linnya/renderer-ui';

const toolbarRef = ref(null);
const isOpen = computed(() => floatingToolbarService.state.isOpen);
const position = computed(() => floatingToolbarService.state.position);
const items = computed(() => floatingToolbarService.state.items);

// 工具条挂载或按钮集合变化后按真实渲染尺寸复测定位，避免依赖估算宽高造成越界或压住标签栏。
watch(
  () => [isOpen.value, items.value],
  ([open]) => {
    if (!open) return;
    floatingToolbarService.reposition(toolbarRef.value?.element ?? null);
  },
  { flush: 'post' },
);
</script>

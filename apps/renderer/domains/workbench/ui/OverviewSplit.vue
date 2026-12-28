<template>
  <div
    class="workbench-split"
    role="tabpanel"
    :aria-label="workbenchMessage(`workbench.section.${page}`)"
    :class="{ 'is-open': selected !== null }"
  >
    <div ref="list" @scroll.passive="reportPosition" tabindex="-1" class="workbench-split__list" data-testid="workbench-list" data-linnya-scrollbar="large">
      <slot />
    </div>
    <div
      v-if="selected !== null"
      ref="panel"
      tabindex="-1"
      class="workbench-split__panel"
      data-testid="workbench-detail"
      data-linnya-scrollbar="large"
    >
      <slot name="panel" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue';
import { useEscapeLayer } from '@linnya/renderer-ui';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';
import { useScrollRestore } from './useScrollRestore';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const emit = defineEmits<{ 'at-top': [atTop: boolean] }>();
function reportPosition(): void {
  emit('at-top', list.value?.scrollTop === 0);
}

const props = defineProps<{ selected: string | null }>();
const { workbenchMessage } = useWorkbenchLocalization();
const view = useWorkbenchViewStore();
const page = view.page;
const list = useTemplateRef('list');
const panel = useTemplateRef('panel');
let beforeOpen = view.scroll.beforeOpen;
const { stop: stopRestore } = useScrollRestore(panel, view.scroll.panel);

useEscapeLayer({ active: () => props.selected !== null, onEscape: view.closePanel });

onMounted(() => {
  if (list.value) list.value.scrollTop = view.scroll.list;
});

onBeforeUnmount(() => {
  // 切换页签时新页已经重置了位置，只有离开总览才留返回点。
  if (page !== view.page) return;
  view.rememberScroll({ list: list.value?.scrollTop ?? 0, panel: panel.value?.scrollTop ?? 0, beforeOpen });
});

watch(() => props.selected, (key, previous) => {
  stopRestore();
  // 打开项目时卡片网格会重排成紧凑列表，先记下原网格的位置。
  if (key !== null && previous === null) beforeOpen = list.value?.scrollTop ?? 0;
});

watch(() => props.selected, (key, previous) => {
  const host = list.value;
  if (!host) return;
  if (key === null) {
    host.scrollTop = beforeOpen;
    const origin = [...host.querySelectorAll<HTMLElement>('[data-overview-id]')]
      .find(row => row.dataset.overviewId === previous);
    (origin ?? host).focus();
    return;
  }
  if (panel.value) {
    panel.value.scrollTop = 0;
    // 换件时旧控件随面板销毁，焦点若已丢失就交给新的详情区。用户仍在列表上时不抢焦点。
    if (previous === null || document.activeElement === document.body) panel.value.focus({ preventScroll: true });
  }
  host.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
}, { flush: 'post' });
</script>

<template>
  <div
    class="workbench-split"
    role="tabpanel"
    :aria-label="workbenchMessage(`workbench.section.${page}`)"
    :class="{ 'is-open': selected !== null }"
  >
    <div ref="list" class="workbench-split__list" data-testid="workbench-list" data-linnya-scrollbar="large">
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
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const props = defineProps<{ selected: string | null }>();
const { workbenchMessage } = useWorkbenchLocalization();
const view = useWorkbenchViewStore();
const page = view.page;
const list = useTemplateRef('list');
const panel = useTemplateRef('panel');
let beforeOpen = view.scroll.beforeOpen;
let pendingRestore: ResizeObserver | undefined;

useEscapeLayer({ active: () => props.selected !== null, onEscape: view.closePanel });

onMounted(() => {
  if (list.value) list.value.scrollTop = view.scroll.list;
  const host = panel.value;
  const top = view.scroll.panel;
  if (!host || !top) return;
  host.scrollTop = top;
  // 返回问卷、决策等异步内容时，首帧只有骨架，浏览器会把原滚动位置截到骨架底部。
  const content = host.firstElementChild;
  if (content && host.scrollTop < top) {
    pendingRestore = new ResizeObserver(() => {
      host.scrollTop = top;
      if (host.scrollTop >= top) pendingRestore?.disconnect();
    });
    pendingRestore.observe(content);
  }
});

onBeforeUnmount(() => {
  pendingRestore?.disconnect();
  // 切换页签时新页已经重置了位置，只有离开总览才留返回点。
  if (page !== view.page) return;
  view.rememberScroll({ list: list.value?.scrollTop ?? 0, panel: panel.value?.scrollTop ?? 0, beforeOpen });
});

watch(() => props.selected, (key, previous) => {
  pendingRestore?.disconnect();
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
    origin?.focus();
    return;
  }
  if (panel.value) {
    panel.value.scrollTop = 0;
    if (previous === null) panel.value.focus({ preventScroll: true });
  }
  host.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
}, { flush: 'post' });
</script>

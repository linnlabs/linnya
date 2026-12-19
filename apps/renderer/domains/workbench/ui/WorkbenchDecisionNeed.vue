<!-- 一张待定的决策卡：收起时和其他待办同样是一行，点开就地显示完整卡片，不离开工作台就能选定。 -->
<template>
  <div v-if="expanded" ref="panel" class="workbench-decision" tabindex="-1" data-testid="workbench-decision">
    <slot />
    <div class="workbench-decision__actions">
      <button type="button" class="workbench-more" @click="emit('open')">{{ workbenchMessage('workbench.needs.openConversation') }}</button>
      <button type="button" class="workbench-more" @click="view.toggle(key)">{{ workbenchMessage('workbench.less') }}</button>
    </div>
  </div>
  <WorkbenchNeedRow v-else :need="need" @open="expand" />
</template>

<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from 'vue';
import type { WorkbenchNeed } from '@app/schemas/workbench';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import WorkbenchNeedRow from './WorkbenchNeedRow.vue';

const props = defineProps<{ readonly need: Extract<WorkbenchNeed, { kind: 'decision' }> }>();
const emit = defineEmits<{ open: [] }>();
defineSlots<{ default: () => unknown }>();

const { workbenchMessage } = useWorkbenchLocalization();
/** 记在页面的视图 store 里：去对话里看完上下文再返回，卡片还开着。 */
const view = useWorkbenchViewStore();
const key = computed(() => `decision:${props.need.id}`);
const expanded = computed(() => view.expanded.has(key.value));
const panel = useTemplateRef<HTMLElement>('panel');

async function expand(): Promise<void> {
  view.toggle(key.value);
  await nextTick();
  // 被点的那一行已经换成卡片，焦点跟过去，键盘用户才能接着选。
  panel.value?.focus({ preventScroll: true });
}
</script>

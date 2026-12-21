<!-- 一件事处理完之后去哪：回到列表，或接着看下一件。 -->
<template>
  <div ref="root" class="workbench-review__actions">
    <BaseButton variant="plain" size="md" data-testid="workbench-need-back" @click="emit('close')">
      {{ workbenchMessage('workbench.backToOverview') }}
    </BaseButton>
    <BaseButton
      v-if="hasNext"
      variant="primary"
      size="md"
      data-testid="workbench-need-continue"
      @click="emit('next')"
    >
      {{ workbenchMessage('workbench.needs.next') }}
    </BaseButton>
  </div>
</template>

<script setup lang="ts">
import { onMounted, useTemplateRef } from 'vue';
import { BaseButton } from '@linnya/renderer-ui';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const props = defineProps<{ readonly hasNext: boolean; readonly focusOnMount?: boolean }>();
const emit = defineEmits<{ close: []; next: [] }>();
const { workbenchMessage } = useWorkbenchLocalization();
const root = useTemplateRef('root');

onMounted(() => {
  if (!props.focusOnMount) return;
  // 刚按下的提交按钮已经不在了，焦点接到这里，连续处理时按回车就能往下走。用户已去别处时不抢。
  const { activeElement } = document;
  const panel = root.value?.closest('[data-testid=workbench-need-panel]');
  if (activeElement !== document.body && !panel?.contains(activeElement)) return;
  root.value?.querySelector<HTMLElement>('button:last-of-type')?.focus({ preventScroll: true });
});
</script>

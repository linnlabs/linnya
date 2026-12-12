<template>
  <HoverTooltip :text="layoutMessage('layout.header.newConversation')" placement="bottom">
    <IconButton
      :label="layoutMessage('layout.header.newConversation')"
      :tooltip="false"
      class="project-workspace-action"
      @click="emit('start')"
    >
      <AddIcon class="project-workspace-action-icon" />
    </IconButton>
  </HoverTooltip>
  <HoverTooltip :text="layoutMessage('layout.header.history')" placement="bottom">
    <IconButton
      ref="historyButton"
      :label="layoutMessage('layout.header.history')"
      :tooltip="false"
      class="project-workspace-action"
      :active="historyOpen"
      @click="emit('history')"
    >
      <HistoryIcon class="project-workspace-action-icon" />
    </IconButton>
  </HoverTooltip>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { HoverTooltip, IconButton, type IconButtonExposed } from '@linnya/renderer-ui';
import { AddIcon, HistoryIcon } from '@linnya/renderer-ui/icons';
import { useLayoutLocalization } from '../composables/useLayoutLocalization';

defineProps<{ historyOpen: boolean }>();
const emit = defineEmits<{ start: []; history: [] }>();
const { layoutMessage } = useLayoutLocalization();
const historyButton = ref<IconButtonExposed | null>(null);
defineExpose({ element: computed(() => historyButton.value?.element ?? null) });
</script>

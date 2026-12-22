<!-- 删除确认框：保留历史回复与改过的文档，30 天内可恢复。 -->
<template>
  <AlertDialog
    :visible="visible"
    :title="customAgentMessage('customAgents.delete.title', { name: agentName })"
    :message="dialogMessage"
    :confirm-text="customAgentMessage('customAgents.delete.confirm')"
    :cancel-text="customAgentMessage('customAgents.delete.cancel')"
    is-confirmation
    is-dangerous-action
    @confirm="emit('confirm')"
    @cancel="emit('cancel')"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { AlertDialog } from '@linnya/renderer-ui';
import { useCustomAgentLocalization } from './useCustomAgentLocalization';

const props = withDefaults(defineProps<{
  readonly visible: boolean;
  readonly agentName: string;
  readonly scheduledTaskCount?: number;
}>(), {
  scheduledTaskCount: 0,
});

const emit = defineEmits<{
  confirm: [];
  cancel: [];
}>();

const { customAgentMessage } = useCustomAgentLocalization();

const dialogMessage = computed(() => {
  const base = customAgentMessage('customAgents.delete.message');
  if (props.scheduledTaskCount <= 0) return base;
  return base + customAgentMessage('customAgents.delete.scheduledTasksNotice', {
    count: props.scheduledTaskCount,
  });
});
</script>

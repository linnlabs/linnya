<!-- 删除确认框：保留历史回复与改过的文档，30 天内可恢复。 -->
<template>
  <AlertDialog
    :visible="visible"
    :title="customAgentMessage('customAgents.delete.title', { name: agentName })"
    :message="customAgentMessage('customAgents.delete.message')"
    :confirm-text="customAgentMessage('customAgents.delete.confirm')"
    :cancel-text="customAgentMessage('customAgents.delete.cancel')"
    is-confirmation
    is-dangerous-action
    @confirm="emit('confirm')"
    @cancel="emit('cancel')"
  />
</template>

<script setup lang="ts">
import { AlertDialog } from '@linnya/renderer-ui';
import { useCustomAgentLocalization } from './useCustomAgentLocalization';

defineProps<{
  readonly visible: boolean;
  readonly agentName: string;
}>();

const emit = defineEmits<{
  confirm: [];
  cancel: [];
}>();

const { customAgentMessage } = useCustomAgentLocalization();
</script>

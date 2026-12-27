<!--
  总览里的就地命令审批：直接挂载对话的 CommandApprovalPanel（按对话筛选），不自画批准按钮。
-->
<template>
  <div class="workbench-review__approval-host">
    <CommandApprovalPanel v-if="matchingPending" :conversation-id="conversationId" :panel-title="panelTitle" frameless />
    <div v-else class="workbench-review__content">
      <p class="workbench-review__prose">{{ workbenchMessage('workbench.needs.approvalUnavailable') }}</p>
      <div class="workbench-review__actions">
        <BaseButton variant="primary" size="md" @click="emit('open', openTarget)">
          {{ workbenchMessage('workbench.needs.openConversation') }}
        </BaseButton>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue';
import type { CommandApprovalRequestId } from '@app/schemas/commands';
import { BaseButton } from '@linnya/renderer-ui';
import {
  CommandApprovalPanel,
  useCommandApprovalProjectionStore,
} from '@/domains/conversation/features/command-approval';
import { useWorkbenchLocalization, type WorkbenchTarget } from '@/domains/workbench';

const props = defineProps<{
  readonly conversationId: string;
  readonly panelTitle: string;
  readonly openTarget: WorkbenchTarget;
}>();

const emit = defineEmits<{
  submitting: [id: CommandApprovalRequestId];
  open: [target: WorkbenchTarget];
}>();

const { workbenchMessage } = useWorkbenchLocalization();
const approvalStore = useCommandApprovalProjectionStore();

const matchingPending = computed(() => (
  approvalStore.snapshot?.pending.find(item => item.conversation_id === props.conversationId) ?? null
));

// 在用户切走前把本次审批交给页面跟踪，其他对话的请求与当前条目无关。
watch(
  () => approvalStore.submittingRequestId,
  requestId => {
    if (requestId && matchingPending.value?.approval_request_id === requestId) {
      emit('submitting', requestId);
    }
  },
  { flush: 'sync' },
);
</script>

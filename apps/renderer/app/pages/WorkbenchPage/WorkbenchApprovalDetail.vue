<!--
  总览里的就地命令审批：直接挂载对话的 CommandApprovalPanel（按对话筛选），不自画批准按钮。
-->
<template>
  <div class="workbench-review__approval-host">
    <CommandApprovalPanel v-if="matchingPending" :conversation-id="conversationId" />
    <div v-else class="workbench-review__content">
      <h3 class="workbench-review__title">{{ title }}</h3>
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
import { computed, ref, watch } from 'vue';
import { BaseButton } from '@linnya/renderer-ui';
import {
  CommandApprovalPanel,
  useCommandApprovalProjectionStore,
} from '@/domains/conversation/features/command-approval';
import { useWorkbenchLocalization, type WorkbenchTarget } from '@/domains/workbench';

const props = defineProps<{
  readonly conversationId: string;
  readonly title: string;
  readonly openTarget: WorkbenchTarget;
}>();

const emit = defineEmits<{
  completed: [];
  open: [target: WorkbenchTarget];
}>();

const { workbenchMessage } = useWorkbenchLocalization();
const approvalStore = useCommandApprovalProjectionStore();

const matchingPending = computed(() => (
  approvalStore.snapshot?.pending.find(item => item.conversation_id === props.conversationId) ?? null
));

/** 只追踪由当前面板提交的审批请求；完成后通知外层切到下一件，避免误把外部消失当本地提交。 */
const submittedRequestId = ref<string | null>(null);

watch(
  () => approvalStore.submittingRequestId,
  requestId => {
    if (requestId && matchingPending.value?.approval_request_id === requestId) {
      submittedRequestId.value = requestId;
    }
  },
);

watch(
  () => approvalStore.snapshot?.pending,
  pendingList => {
    const tracked = submittedRequestId.value;
    if (!tracked) return;
    const stillPending = pendingList?.some(item => item.approval_request_id === tracked) ?? false;
    if (!stillPending) {
      submittedRequestId.value = null;
      emit('completed');
    }
  },
);
</script>

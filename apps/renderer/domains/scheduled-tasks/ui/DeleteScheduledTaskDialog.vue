<!--
  删除定时任务的确认框。任务正在运行时多给一个“同时停止”的勾选，默认不停，让正在跑的这次跑完。
  本地命令没有对话；等待批准的命令删除时会直接取消审批。
-->
<template>
  <Modal
    :is-visible="visible"
    :title="scheduledTaskMessage('scheduledTasks.delete.title', { name: task.name })"
    width="460px"
    min-height="auto"
    layer="alert"
    @close="emit('cancel')"
  >
    <div class="scheduled-task-delete">
      <p class="scheduled-task-delete__message">
        {{ mainMessage }}
        <template v-if="task.run_count > 0">
          {{ scheduledTaskMessage(
            isCommand ? 'scheduledTasks.delete.commandHistoryCleared' : 'scheduledTasks.delete.keptConversations',
            { count: task.run_count },
          ) }}
        </template>
      </p>
      <CustomCheckbox v-if="canStopRunning" v-model="stopRunning">
        {{ scheduledTaskMessage('scheduledTasks.delete.stopRunning') }}
      </CustomCheckbox>
    </div>
    <template #footer>
      <div class="scheduled-task-dialog-footer">
        <ActionButtons
          :primary-action-text="scheduledTaskMessage('scheduledTasks.delete.confirm')"
          :secondary-action-text="scheduledTaskMessage('scheduledTasks.editor.cancel')"
          primary-variant="danger"
          :is-primary-action-disabled="busy"
          @primary-click="emit('confirm', canStopRunning && stopRunning)"
          @secondary-click="emit('cancel')"
        />
      </div>
    </template>
  </Modal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ScheduledTask } from '@app/schemas/scheduled-tasks';
import { ActionButtons, CustomCheckbox, Modal } from '@linnya/renderer-ui';
import { useScheduledTaskLocalization } from './useScheduledTaskLocalization';

const props = defineProps<{
  readonly visible: boolean;
  readonly task: ScheduledTask;
  readonly busy: boolean;
}>();

const emit = defineEmits<{
  confirm: [stopRunning: boolean];
  cancel: [];
}>();

const { scheduledTaskMessage } = useScheduledTaskLocalization();
const stopRunning = ref(false);
const isCommand = computed(() => props.task.command !== undefined);
const isCommandAwaitingApproval = computed(() => isCommand.value && props.task.state === 'awaiting_approval');
const canStopRunning = computed(() => (
  isCommand.value
    ? props.task.state === 'running'
    : props.task.state === 'running' || props.task.state === 'awaiting_approval'
));

const mainMessage = computed(() => {
  if (isCommandAwaitingApproval.value) {
    return scheduledTaskMessage('scheduledTasks.delete.commandAwaitingApprovalMessage');
  }
  return scheduledTaskMessage(
    canStopRunning.value ? 'scheduledTasks.delete.runningMessage' : 'scheduledTasks.delete.message',
  );
});

watch(() => props.visible, visible => {
  if (visible) stopRunning.value = false;
});
</script>

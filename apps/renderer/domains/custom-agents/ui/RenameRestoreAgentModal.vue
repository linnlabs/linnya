<!-- 最近删除恢复遇重名时的“换个名称恢复”弹窗：预填建议名，重名报错直接写在输入框下方。 -->
<template>
  <Modal
    :is-visible="modal !== null"
    :title="customAgentMessage('customAgents.deleted.renameTitle')"
    width="420px"
    @close="emit('cancel')"
  >
    <form
      v-if="modal"
      id="custom-agent-rename-restore-form"
      class="custom-agent-rename-modal"
      novalidate
      data-testid="custom-agent-rename-modal"
      @submit.prevent="emit('confirm')"
    >
      <CustomTextInput
        ref="inputRef"
        :model-value="modal.draftName"
        :placeholder="customAgentMessage('customAgents.deleted.renamePlaceholder')"
        :aria-label="customAgentMessage('customAgents.editor.name')"
        :aria-invalid="Boolean(modal.error)"
        data-testid="custom-agent-rename-input"
        @update:model-value="value => emit('update:name', value)"
      />
      <p
        v-if="modal.error"
        class="custom-agent-editor__error"
        role="alert"
        data-testid="custom-agent-rename-error"
      >
        {{ modal.error }}
      </p>
    </form>

    <template #footer>
      <ActionButtons
        class="custom-agent-rename-modal__actions"
        :primary-action-text="modal?.submitting
          ? customAgentMessage('customAgents.deleted.restoring')
          : customAgentMessage('customAgents.deleted.renameConfirm')"
        :secondary-action-text="customAgentMessage('customAgents.deleted.renameCancel')"
        :is-primary-action-disabled="Boolean(modal?.submitting)"
        :is-secondary-action-disabled="Boolean(modal?.submitting)"
        @primary-click="emit('confirm')"
        @secondary-click="emit('cancel')"
      />
    </template>
  </Modal>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { ActionButtons, CustomTextInput, Modal } from '@linnya/renderer-ui';
import type { RenameRestoreModalState } from '../orchestration/useRecentlyDeletedCustomAgents';
import { useCustomAgentLocalization } from './useCustomAgentLocalization';

const props = defineProps<{
  readonly modal: RenameRestoreModalState | null;
}>();

const emit = defineEmits<{
  'update:name': [name: string];
  confirm: [];
  cancel: [];
}>();

const { customAgentMessage } = useCustomAgentLocalization();
const inputRef = ref<InstanceType<typeof CustomTextInput> | null>(null);

watch(
  () => props.modal?.id,
  (id) => {
    if (!id) return;
    void nextTick(() => {
      inputRef.value?.focus();
    });
  },
);
</script>

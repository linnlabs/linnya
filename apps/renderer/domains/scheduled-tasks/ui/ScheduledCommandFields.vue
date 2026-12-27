<template>
  <div class="scheduled-task-editor__command-fields">
    <div class="scheduled-task-editor__command-grid">
      <label class="scheduled-task-editor__field">
        <span class="scheduled-task-editor__field-label">{{ scheduledTaskMessage('scheduledTasks.editor.commandProgram') }}</span>
        <CustomTextInput
          :model-value="commandDraft.program"
          :placeholder="scheduledTaskMessage('scheduledTasks.editor.commandProgramPlaceholder')"
          :aria-label="scheduledTaskMessage('scheduledTasks.editor.commandProgram')"
          data-testid="scheduled-task-command-program"
          @update:model-value="value => emit('patch', { program: value })"
        />
      </label>
      <label class="scheduled-task-editor__field">
        <span class="scheduled-task-editor__field-label">{{ scheduledTaskMessage('scheduledTasks.editor.commandEntry') }}</span>
        <CustomTextInput
          :model-value="commandDraft.entry"
          :placeholder="scheduledTaskMessage('scheduledTasks.editor.commandEntryPlaceholder')"
          :aria-label="scheduledTaskMessage('scheduledTasks.editor.commandEntry')"
          data-testid="scheduled-task-command-entry"
          @update:model-value="value => emit('patch', { entry: value })"
        />
      </label>
    </div>
    <p v-if="commandErrors.program" class="scheduled-task-editor__error" data-testid="scheduled-task-command-program-error">
      {{ scheduledTaskMessage(commandErrors.program) }}
    </p>
    <p v-if="commandErrors.entry" class="scheduled-task-editor__error">
      {{ scheduledTaskMessage(commandErrors.entry) }}
    </p>

    <div class="scheduled-task-editor__disclosure">
      <BaseButton
        type="button"
        variant="plain"
        size="sm"
        class="scheduled-task-editor__disclosure-trigger"
        :aria-expanded="commandDetailsOpen"
        data-testid="scheduled-task-command-details-toggle"
        @click="commandDetailsOpen = !commandDetailsOpen"
      >
        <template #icon>
          <ChevronIcon
            direction="right"
            class="scheduled-task-editor__disclosure-chevron"
            :class="{ 'is-open': commandDetailsOpen }"
          />
        </template>
        {{ scheduledTaskMessage('scheduledTasks.editor.commandDetails') }}
        <span v-if="!commandDetailsOpen && detailsSummary" class="scheduled-task-editor__disclosure-preview">
          {{ detailsSummary }}
        </span>
      </BaseButton>

      <div v-if="commandDetailsOpen" class="scheduled-task-editor__disclosure-body">
        <div class="scheduled-task-editor__field">
          <div class="scheduled-task-editor__field-head">
            <span class="scheduled-task-editor__field-label">{{ scheduledTaskMessage('scheduledTasks.editor.commandArgs') }}</span>
            <BaseButton
              type="button"
              variant="ghost"
              size="sm"
              data-testid="scheduled-task-command-add-arg"
              @click="emit('addArg')"
            >
              <template #icon><AddIcon /></template>
              {{ scheduledTaskMessage('scheduledTasks.editor.commandArgAdd') }}
            </BaseButton>
          </div>
          <p class="scheduled-task-editor__field-hint">{{ scheduledTaskMessage('scheduledTasks.editor.commandArgsHint') }}</p>
          <div v-if="commandDraft.args.length > 0" class="scheduled-task-editor__arg-list">
            <div
              v-for="(arg, index) in commandDraft.args"
              :key="arg.id"
              class="scheduled-task-editor__arg-row"
            >
              <CustomTextInput
                class="scheduled-task-editor__arg-input"
                :model-value="arg.value"
                :placeholder="scheduledTaskMessage('scheduledTasks.editor.commandArgPlaceholder', { index: index + 1 })"
                :aria-label="scheduledTaskMessage('scheduledTasks.editor.commandArgLabel', { index: index + 1 })"
                data-testid="scheduled-task-command-arg"
                @update:model-value="value => emit('updateArg', arg.id, value)"
              />
              <IconButton
                size="sm"
                tone="danger"
                :label="scheduledTaskMessage('scheduledTasks.editor.commandArgRemove', { index: index + 1 })"
                data-testid="scheduled-task-command-remove-arg"
                @click="emit('removeArg', arg.id)"
              >
                <CloseIcon />
              </IconButton>
            </div>
          </div>
          <p v-if="commandErrors.args" class="scheduled-task-editor__error">
            {{ scheduledTaskMessage(commandErrors.args) }}
          </p>
        </div>

        <div class="scheduled-task-editor__command-meta-grid">
          <label class="scheduled-task-editor__field">
            <span class="scheduled-task-editor__field-label">{{ scheduledTaskMessage('scheduledTasks.editor.commandCwd') }}</span>
            <CustomTextInput
              :model-value="commandDraft.cwd"
              :placeholder="scheduledTaskMessage('scheduledTasks.editor.commandCwdPlaceholder')"
              :aria-label="scheduledTaskMessage('scheduledTasks.editor.commandCwd')"
              data-testid="scheduled-task-command-cwd"
              @update:model-value="value => emit('patch', { cwd: value })"
            />
            <p v-if="commandErrors.cwd" class="scheduled-task-editor__error" data-testid="scheduled-task-command-cwd-error">
              {{ scheduledTaskMessage(commandErrors.cwd) }}
            </p>
          </label>
          <label class="scheduled-task-editor__field">
            <span class="scheduled-task-editor__field-label">{{ scheduledTaskMessage('scheduledTasks.editor.commandTimeout') }}</span>
            <CustomNumberInput
              :model-value="commandDraft.timeoutSeconds"
              :min="COMMAND_TIMEOUT_MIN_SECONDS"
              :max="COMMAND_TIMEOUT_MAX_SECONDS"
              :step="1"
              align="left"
              full-width
              :aria-label="scheduledTaskMessage('scheduledTasks.editor.commandTimeout')"
              data-testid="scheduled-task-command-timeout"
              @update:model-value="value => emit('patch', { timeoutSeconds: value })"
            />
            <span class="scheduled-task-editor__field-hint">{{ scheduledTaskMessage('scheduledTasks.editor.commandTimeoutRange') }}</span>
            <p v-if="commandErrors.timeoutSeconds" class="scheduled-task-editor__error" data-testid="scheduled-task-command-timeout-error">
              {{ scheduledTaskMessage(commandErrors.timeoutSeconds) }}
            </p>
          </label>
        </div>
      </div>
    </div>

    <div class="scheduled-task-editor__watch" data-testid="scheduled-task-watch-section">
      <Switch
        :model-value="watchSupported && watchFolder"
        :disabled="!watchSupported"
        :ariaLabel="scheduledTaskMessage('scheduledTasks.watch.aria')"
        data-testid="scheduled-task-watch-folder"
        @update:model-value="emit('update:watchFolder', $event)"
      >
        {{ scheduledTaskMessage('scheduledTasks.watch.label') }}
      </Switch>
      <p
        v-if="!watchSupported"
        class="scheduled-task-editor__field-hint"
        data-testid="scheduled-task-watch-unsupported"
      >
        {{ scheduledTaskMessage('scheduledTasks.watch.onceUnsupported') }}
      </p>
      <p
        v-else
        class="scheduled-task-editor__field-hint"
        data-testid="scheduled-task-watch-rules"
      >
        {{ scheduledTaskMessage('scheduledTasks.watch.rules') }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { BaseButton, CustomNumberInput, CustomTextInput, IconButton, Switch } from '@linnya/renderer-ui';
import { AddIcon, ChevronIcon, CloseIcon } from '@linnya/renderer-ui/icons';
import {
  COMMAND_TIMEOUT_MAX_SECONDS,
  COMMAND_TIMEOUT_MIN_SECONDS,
  summarizeCommandDetails,
  type CommandDraft,
  type CommandDraftErrors,
} from '../functions/commandDraft';
import { useScheduledTaskLocalization } from './useScheduledTaskLocalization';

const props = defineProps<{
  commandDraft: CommandDraft;
  commandErrors: CommandDraftErrors;
  watchFolder: boolean;
  watchSupported: boolean;
}>();
const emit = defineEmits<{
  patch: [patch: Partial<CommandDraft>];
  addArg: [];
  updateArg: [id: number, value: string];
  removeArg: [id: number];
  'update:watchFolder': [value: boolean];
}>();
const commandDetailsOpen = defineModel<boolean>('expanded', { required: true });
const { scheduledTaskMessage } = useScheduledTaskLocalization();
const detailsSummary = computed(() => summarizeCommandDetails(props.commandDraft, scheduledTaskMessage));
</script>

<template>
  <div class="command-execution-card">
    <div class="command-execution-card__terminal-window">
      <div class="command-execution-card__command-line">
        <span class="command-execution-card__prompt" aria-hidden="true">$</span>
        <code class="command-execution-card__command">{{ commandText }}</code>
      </div>

      <div
        v-if="ptyScreen"
        class="command-execution-card__output command-execution-card__output--pty"
        data-linnya-scrollbar="small"
      >
        <PtyTerminalScreen :screen="ptyScreen" />
      </div>
      <pre
        v-else-if="outputPresentation.kind === 'output'"
        class="command-execution-card__output"
        data-linnya-scrollbar="small"
      >{{ outputPresentation.text }}</pre>
      <div
        v-else-if="outputPresentation.kind === 'empty'"
        class="command-execution-card__empty"
      >
        {{ conversationMessage(outputPresentation.messageKey, outputPresentation.params) }}
      </div>

      <div
        v-if="
          data.incomplete ||
          shellData?.lastProcessRejectionCode ||
          settlementFailureText ||
          auditIncomplete
        "
        class="command-execution-card__notices"
      >
        <div v-if="data.incomplete" class="command-execution-card__warning">
          {{ incompleteText }}
        </div>
        <div v-if="shellData?.lastProcessRejectionCode" class="command-execution-card__warning">
          {{
            conversationMessage('conversation.tool.command.actionRejected', {
              action: shellData.lastProcessAction || 'process',
            })
          }}
        </div>
        <div v-if="settlementFailureText" class="command-execution-card__warning">
          {{ settlementFailureText }}
        </div>
        <div v-if="auditIncomplete" class="command-execution-card__warning">
          {{ conversationMessage('conversation.tool.command.auditIncomplete') }}
        </div>
      </div>

      <div class="command-execution-card__footer">
        <div class="command-execution-card__footer-left">
          <span
            v-if="display.approvalStatus"
            class="command-execution-card__status"
          >
            {{ approvalStatusText }}
          </span>
          <ToolActivityIndicator
            v-else-if="presentation.status === 'loading' && (data.state === 'starting' || data.state === 'running')"
            :running-label="stateText"
            compact
          />
          <span v-else class="command-execution-card__status" :class="`is-${outcome}`">
            {{ footerStatusText }}
          </span>
          <IconButton
            :label="conversationMessage('conversation.tool.command.cancel')"
            size="xs"
            class="command-execution-card__cancel"
            v-if="canCancel"
            :disabled="isCancelling"
            @click="cancelCurrentCommand"
          >
            <CloseIcon />
          </IconButton>
          <button
            v-if="canSubmitProtectedInput"
            type="button"
            class="command-execution-card__protected-input"
            :title="conversationMessage('conversation.tool.command.protectedInput.open')"
            @click="openProtectedInput"
          >
            <EyeIcon :visible="false" />
            <span>{{ conversationMessage('conversation.tool.command.protectedInput.open') }}</span>
          </button>
        </div>
        <div class="command-execution-card__footer-right">
          <span v-if="durationText" class="command-execution-card__duration">
            {{ durationText }}
          </span>
          <IconButton
            :label="copyButtonTitle"
            size="xs"
            class="command-execution-card__copy"
            :class="{
              'is-copied': copyFeedback === 'copied',
              'is-failed': copyFeedback === 'failed',
            }"
            @click="copyCommandAndOutput"
          >
            <CopyIcon :copied="copyFeedback === 'copied'" />
          </IconButton>
        </div>
      </div>
    </div>
    <CommandProtectedInputDialog
      :visible="protectedInputVisible"
      :command="commandText"
      :submitting="protectedInputSubmitting"
      :error-text="protectedInputErrorText"
      @close="closeProtectedInput"
      @submit="submitProtectedInput"
    />
  </div>
</template>

<script setup lang="ts">
import { IconButton } from '@linnya/renderer-ui';
import { computed, ref, watch } from 'vue';
import { useActionFeedback } from '../../../ui/composables/useActionFeedback';
import type { ToolCardPresentation, ToolUiExecutionIdentity } from '@linnya/plugin-host-contract/renderer/toolUi';

import { useConversationLocalization } from '../../../ui/useConversationLocalization';
import type {
  CommandExecutionPresentationData,
  ShellCommandExecutionPresentationData,
} from '../definitions/commandExecutionPresentation';
import {
  formatCommandExecutionDuration,
  projectCommandClipboardText,
  projectCommandIncompleteReasonKeys,
  resolveCommandExecutionOutputPresentation,
} from '../functions/projectCommandExecutionDetails';
import { resolveCommandExecutionOutcome } from '../functions/resolveCommandExecutionOutcome';
import PtyTerminalScreen from './PtyTerminalScreen.vue';
import CommandProtectedInputDialog from './CommandProtectedInputDialog.vue';
import { CloseIcon } from '@linnya/renderer-ui/icons';
import { CopyIcon } from '@linnya/renderer-ui/icons';
import { EyeIcon } from '@linnya/renderer-ui/icons';
import { useCommandCardControlStore } from '../store/commandCardControlStore';
import {
  cancelCommandFromCurrentCard,
  submitProtectedInputFromCurrentCard,
} from '../orchestration/useCommandCardControl';
import { useCommandExecutionDisplay } from '../orchestration/useCommandExecutionDisplay';
import { ToolActivityIndicator } from '../../../shared/execution-presentation';
import './CommandExecutionCard.css';

const props = defineProps<{
  readonly presentation: ToolCardPresentation<CommandExecutionPresentationData>;
  readonly messageId?: string;
  readonly conversationId?: string;
  readonly toolIdentity?: ToolUiExecutionIdentity;
}>();
const { conversationMessage, currentLocale } = useConversationLocalization();
const controlStore = useCommandCardControlStore();
const protectedInputVisible = ref(false);
const protectedInputSubmitting = ref(false);
const protectedInputFailureCode = ref<string>();
const { feedback: copyFeedback, show: showCopyFeedback } = useActionFeedback<'idle' | 'copied' | 'failed'>('idle');
const display = useCommandExecutionDisplay({
  presentation: () => props.presentation,
  conversationId: () => props.conversationId,
  toolIdentity: () => props.toolIdentity,
});
const data = computed(() => display.value.data);
const approvalStatusText = computed(() => conversationMessage(
  display.value.approvalStatus === 'awaiting_reply'
    ? 'conversation.tool.command.awaitingApproval'
    : 'conversation.tool.command.approvalProcessing',
));
const shellData = computed<ShellCommandExecutionPresentationData | null>(() =>
  data.value.kind === 'command_execution' && data.value.source === 'shell' ? data.value : null
);
const commandText = computed(
  () =>
    shellData.value?.command ??
    (data.value.kind === 'command_execution' && data.value.source === 'process'
      ? conversationMessage('conversation.tool.command.processAction', {
          action: data.value.action,
        })
      : conversationMessage('conversation.tool.command.running'))
);
const ptyScreen = computed(() =>
  data.value.display?.mode === 'pty' ? (data.value.display.screen ?? null) : null
);
const outputPresentation = computed(() => resolveCommandExecutionOutputPresentation(data.value));
const canCancel = computed(() => {
  const source = data.value;
  return (
    source.kind === 'command_execution' &&
    source.source === 'shell' &&
    source.state === 'running' &&
    Boolean(
      controlStore.snapshot?.capabilities.some(
        value => value.process_handle === source.processHandle
      )
    )
  );
});
const canSubmitProtectedInput = computed(() => {
  const source = data.value;
  if (
    source.kind !== 'command_execution' ||
    source.source !== 'shell' ||
    source.state !== 'running' ||
    !source.processHandle
  )
    return false;
  return Boolean(
    controlStore.snapshot?.capabilities.some(
      value => value.process_handle === source.processHandle && value.protected_input_ticket
    )
  );
});
const isCancelling = computed(
  () =>
    data.value.kind === 'command_execution' &&
    data.value.source === 'shell' &&
    controlStore.cancellingHandle === data.value.processHandle
);
const settlementFailureText = computed(() => {
  const source = data.value;
  if (
    source.kind !== 'command_execution' ||
    source.source !== 'shell' ||
    !source.processHandle ||
    source.state !== 'running'
  )
    return '';
  if (controlStore.snapshot?.settlement_failures.includes(source.processHandle)) {
    return conversationMessage('conversation.tool.command.settlementSaveFailed');
  }
  if (controlStore.pageUnavailable) {
    return conversationMessage('conversation.tool.command.controlUnavailable');
  }
  if (controlStore.failedHandle === source.processHandle) {
    return conversationMessage('conversation.tool.command.cancelFailed');
  }
  return '';
});
const auditIncomplete = computed(() => {
  if (data.value.executionFacts?.audit_status === 'incomplete') return true;
  const processHandle =
    data.value.kind === 'command_execution' ? data.value.processHandle : undefined;
  const snapshot = controlStore.snapshot;
  if (!processHandle || !snapshot || snapshot.conversation_id !== props.conversationId)
    return false;
  return snapshot.audit_failures.includes(processHandle);
});
async function cancelCurrentCommand(): Promise<void> {
  const source = data.value;
  if (source.kind !== 'command_execution' || source.source !== 'shell' || !source.processHandle)
    return;
  await cancelCommandFromCurrentCard(source.processHandle);
}
function openProtectedInput(): void {
  protectedInputFailureCode.value = undefined;
  protectedInputVisible.value = true;
}
function closeProtectedInput(): void {
  if (protectedInputSubmitting.value) return;
  protectedInputVisible.value = false;
  protectedInputFailureCode.value = undefined;
}
async function submitProtectedInput(input: string): Promise<void> {
  const source = data.value;
  if (
    source.kind !== 'command_execution' ||
    source.source !== 'shell' ||
    !source.processHandle ||
    protectedInputSubmitting.value
  )
    return;
  protectedInputSubmitting.value = true;
  protectedInputFailureCode.value = undefined;
  const result = await submitProtectedInputFromCurrentCard(source.processHandle, input);
  protectedInputSubmitting.value = false;
  if (result.status === 'accepted') {
    protectedInputVisible.value = false;
    return;
  }
  protectedInputFailureCode.value = result.status === 'stale' ? 'stale' : result.code;
}
const protectedInputErrorText = computed(() => {
  const code = protectedInputFailureCode.value;
  if (!code) return '';
  if (code === 'stdin_closed' || code === 'incompatible_state' || code === 'stale') {
    return conversationMessage('conversation.tool.command.protectedInput.unavailable');
  }
  return conversationMessage('conversation.tool.command.protectedInput.failed');
});
watch(canSubmitProtectedInput, available => {
  if (available) return;
  protectedInputVisible.value = false;
  protectedInputSubmitting.value = false;
  protectedInputFailureCode.value = undefined;
});
const stateText = computed(() =>
  conversationMessage(`conversation.tool.command.state.${data.value.state}`)
);
const outcome = computed(() => resolveCommandExecutionOutcome(data.value));
const footerStatusText = computed(() => {
  const terminal = data.value.terminal;
  if (terminal?.outcome === 'exited' && terminal.exitCode) {
    return conversationMessage('conversation.tool.command.exitedWithCode', { code: terminal.exitCode });
  }
  if (terminal?.outcome === 'exited' && terminal.signal !== null) {
    return conversationMessage('conversation.tool.command.exitedBySignal', { signal: terminal.signal });
  }
  if (!terminal || terminal.outcome === 'exited') return stateText.value;
  if (terminal.outcome === 'runtime_failure') {
    return conversationMessage('conversation.tool.command.runtimeFailure');
  }
  return conversationMessage(`conversation.tool.command.terminated.${terminal.reason}`);
});
const durationText = computed(() => {
  const timing = data.value.executionFacts?.timing;
  if (!timing || timing.status !== 'started' || timing.settled_at_ms === undefined) return '';
  return formatCommandExecutionDuration(
    timing.started_at_ms,
    timing.settled_at_ms,
    currentLocale.value
  );
});
const copyButtonTitle = computed(() => {
  if (copyFeedback.value === 'copied') {
    return conversationMessage('conversation.turn.action.copied');
  }
  if (copyFeedback.value === 'failed') {
    return conversationMessage('conversation.turn.export.copyFailed');
  }
  return conversationMessage('conversation.tool.command.copy');
});
async function copyCommandAndOutput(): Promise<void> {
  try {
    const clipboardOutput =
      outputPresentation.value.kind === 'output' ? outputPresentation.value.text : '';
    await navigator.clipboard.writeText(
      projectCommandClipboardText(commandText.value, clipboardOutput)
    );
    showCopyFeedback('copied', 2000);
  } catch (error: unknown) {
    console.error('[CommandExecutionCard] 复制命令和输出失败:', error);
    showCopyFeedback('failed', 2000);
  }
}
const incompleteText = computed(() => {
  const reasons = projectCommandIncompleteReasonKeys(data.value.incompleteReasons).map(key =>
    conversationMessage(key)
  );
  const title = conversationMessage('conversation.tool.command.outputIncomplete');
  return reasons.length === 0 ? title : `${title}：${reasons.join('；')}`;
});
</script>

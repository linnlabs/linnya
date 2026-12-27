<!--
  本地命令单次运行详情：只呈现宿主真实返回的进程结果、待批准命令与标准错误摘要，
  按批次显示接收方回执，已提交的结果不被进程退出状态覆盖。
-->
<template>
  <section
    class="scheduled-command-inspector"
    :aria-label="inspectorTitle"
    data-testid="scheduled-command-run-inspector"
  >
    <header class="scheduled-command-inspector__header">
      <div class="scheduled-command-inspector__title-group">
        <h3 class="scheduled-command-inspector__title">{{ inspectorTitle }}</h3>
        <span class="scheduled-command-pill" :class="`is-${statusInfo.tone}`" data-testid="scheduled-command-run-status">{{ statusInfo.text }}</span>
        <span class="scheduled-command-inspector__meta">{{ metaLine }}</span>
      </div>

      <div v-if="run.status === 'running' || run.status === 'awaiting_approval'" class="scheduled-command-inspector__actions">
        <template v-if="run.status === 'awaiting_approval'">
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="controlBusy"
            data-testid="scheduled-command-inspector-allow-once"
            @click="emit('control-command', run.id, 'allow_once')"
          >
            {{ scheduledTaskMessage('scheduledTasks.command.allowOnceStandard') }}
          </BaseButton>
          <BaseButton
            variant="secondary"
            size="sm"
            :disabled="controlBusy"
            data-testid="scheduled-command-inspector-reject"
            @click="emit('control-command', run.id, 'reject')"
          >
            {{ scheduledTaskMessage('scheduledTasks.command.reject') }}
          </BaseButton>
          <BaseButton
            variant="ghost"
            size="sm"
            :disabled="controlBusy"
            data-testid="scheduled-command-inspector-stop"
            @click="emit('control-command', run.id, 'stop')"
          >
            <template #icon><StopCircleIcon /></template>
            {{ scheduledTaskMessage('scheduledTasks.command.stop') }}
          </BaseButton>
        </template>
        <BaseButton
          v-else
          variant="secondary"
          size="sm"
          :disabled="controlBusy"
          data-testid="scheduled-command-inspector-stop"
          @click="emit('control-command', run.id, 'stop')"
        >
          <template #icon><StopCircleIcon /></template>
          {{ scheduledTaskMessage('scheduledTasks.command.stop') }}
        </BaseButton>
      </div>
    </header>

    <div
      v-if="run.status === 'awaiting_approval' && run.pending_command"
      class="scheduled-command-pending"
      data-testid="scheduled-command-pending"
    >
      <div class="scheduled-command-pending__head">
        <h4 class="scheduled-command-pending__title">{{ scheduledTaskMessage('scheduledTasks.inspector.pendingTitle') }}</h4>
        <p class="scheduled-command-pending__hint">{{ scheduledTaskMessage('scheduledTasks.inspector.pendingHint') }}</p>
      </div>
      <p class="scheduled-command-pending__line">{{ formatCommandLine(run.pending_command) }}</p>
      <dl class="scheduled-command-kv">
        <div>
          <dt>{{ scheduledTaskMessage('scheduledTasks.fact.program') }}</dt>
          <dd class="scheduled-command-mono">{{ run.pending_command.program }}</dd>
        </div>
        <div v-if="run.pending_command.entry">
          <dt>{{ scheduledTaskMessage('scheduledTasks.fact.entry') }}</dt>
          <dd class="scheduled-command-mono">{{ run.pending_command.entry }}</dd>
        </div>
        <div>
          <dt>{{ scheduledTaskMessage('scheduledTasks.fact.cwd') }}</dt>
          <dd class="scheduled-command-mono">{{ run.pending_command.cwd }}</dd>
        </div>
        <div>
          <dt>{{ scheduledTaskMessage('scheduledTasks.fact.timeout') }}</dt>
          <dd>{{ scheduledTaskMessage('scheduledTasks.fact.timeoutValue', { seconds: run.pending_command.timeout_seconds }) }}</dd>
        </div>
        <div class="scheduled-command-kv__wide">
          <dt>{{ scheduledTaskMessage('scheduledTasks.fact.args') }}</dt>
          <dd>
            <span v-if="run.pending_command.args.length === 0">
              {{ scheduledTaskMessage('scheduledTasks.fact.argsEmpty') }}
            </span>
            <span v-else class="scheduled-command-arg-chips">
              <code
                v-for="(arg, index) in run.pending_command.args"
                :key="`${index}-${arg}`"
                class="scheduled-command-arg-chip"
                data-testid="scheduled-command-pending-arg"
              >{{ formatCommandArgForDisplay(arg) }}</code>
            </span>
          </dd>
        </div>
      </dl>
    </div>

    <article class="scheduled-command-card" data-testid="scheduled-command-process-result">
      <header class="scheduled-command-card__header">
        <div class="scheduled-command-card__heading">
          <TerminalIcon class="scheduled-command-card__icon" aria-hidden="true" />
          <h4 class="scheduled-command-card__title">{{ scheduledTaskMessage('scheduledTasks.inspector.processTitle') }}</h4>
        </div>
        <span class="scheduled-command-pill" :class="`is-${processPill.tone}`" data-testid="scheduled-command-process-pill">
          {{ processPill.text }}
        </span>
      </header>

      <div v-if="resultNotice" class="scheduled-command-card__notice" data-testid="scheduled-command-result-notice">
        <p class="scheduled-command-card__summary">{{ resultNotice }}</p>
        <LinkButton
          v-if="showEditAction"
          tone="accent"
          underline="hover"
          data-testid="scheduled-command-inspector-edit"
          @click="emit('edit')"
        >
          {{ scheduledTaskMessage('scheduledTasks.inspector.editTaskAction') }}
        </LinkButton>
      </div>
      <p
        v-else-if="isCleanExit && !deliveries.length"
        class="scheduled-command-card__note"
        data-testid="scheduled-command-process-only-note"
      >
        {{ scheduledTaskMessage('scheduledTasks.inspector.processOnlyNote') }}
      </p>

      <dl class="scheduled-command-kv">
        <div>
          <dt>{{ scheduledTaskMessage('scheduledTasks.inspector.exitCode') }}</dt>
          <dd class="scheduled-command-mono" data-testid="scheduled-command-exit-code">{{ exitCodeText }}</dd>
        </div>
        <div>
          <dt>{{ scheduledTaskMessage('scheduledTasks.inspector.duration') }}</dt>
          <dd data-testid="scheduled-command-duration">{{ durationText }}</dd>
        </div>
        <div>
          <dt>{{ scheduledTaskMessage('scheduledTasks.inspector.permission') }}</dt>
          <dd :class="{ 'is-warning': run.permission_level === 'full_access' }" data-testid="scheduled-command-permission">{{ permissionText }}</dd>
        </div>
        <div v-if="reasonSummary">
          <dt>{{ scheduledTaskMessage('scheduledTasks.inspector.reason') }}</dt>
          <dd data-testid="scheduled-command-reason">{{ reasonSummary }}</dd>
        </div>
      </dl>

      <div v-if="stderrText !== null" class="scheduled-command-log" data-testid="scheduled-command-stderr">
        <div class="scheduled-command-log__bar">
          <span>{{ scheduledTaskMessage('scheduledTasks.inspector.stderrTitle') }}</span>
          <IconButton
            size="xs"
            :label="scheduledTaskMessage(copiedStderr ? 'scheduledTasks.inspector.copiedStderr' : 'scheduledTasks.inspector.copyStderr')"
            @click="copyStderr"
          >
            <CheckmarkIcon v-if="copiedStderr" />
            <CopyIcon v-else />
          </IconButton>
        </div>
        <pre class="scheduled-command-log__pre">{{ stderrText }}</pre>
      </div>
    </article>

    <article
      v-for="(receipt, index) in deliveries"
      :key="index"
      class="scheduled-command-card"
      data-testid="scheduled-command-receipt"
    >
      <header class="scheduled-command-card__header">
        <div class="scheduled-command-card__heading">
          <TableIcon class="scheduled-command-card__icon" aria-hidden="true" />
          <h4 class="scheduled-command-card__title">{{ scheduledTaskMessage('scheduledTasks.delivery.title') }}</h4>
        </div>
        <span class="scheduled-command-pill" :class="'is-' + receipt.tone">{{ receipt.label }}</span>
      </header>
      <p class="scheduled-command-card__summary">{{ receipt.destination }}</p>
      <p class="scheduled-command-card__note">{{ receipt.detail }}</p>
      <p class="scheduled-command-inspector__meta">{{ receipt.batch }}</p>
    </article>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useHistoryTime } from '@app/localization';
import { describeScheduledCommandResult, type ScheduledCommandControl, type ScheduledTaskRun } from '@app/schemas/scheduled-tasks';
import { BaseButton, IconButton, LinkButton, useCopyFeedback } from '@linnya/renderer-ui';
import { CheckmarkIcon, CopyIcon, StopCircleIcon, TableIcon, TerminalIcon } from '@linnya/renderer-ui/icons';
import { useSettingsLocalization } from '@/domains/settings/public';
import { formatCommandArgForDisplay, formatCommandLine } from '../functions/commandDraft';
import { PERMISSION_LEVEL_LABEL_KEYS } from '../functions/permissionLevelMessages';
import {
  commandResultDescription,
  commandResultTone,
  formatCommandDuration,
  isCommandConfigError,
  presentDeliveries,
  runReasonText,
  runStatusText,
  type ScheduledTaskTone,
} from '../functions/presentScheduledTask';
import { useScheduledTaskLocalization } from './useScheduledTaskLocalization';

const props = defineProps<{
  readonly run: ScheduledTaskRun;
  readonly controlBusy: boolean;
}>();

const emit = defineEmits<{
  'control-command': [runId: string, action: ScheduledCommandControl['action']];
  edit: [];
}>();

const { currentLocale, scheduledTaskMessage } = useScheduledTaskLocalization();
const { settingsMessage } = useSettingsLocalization();
const { scheduledTime } = useHistoryTime();
const { feedback: copiedStderr, show: markCopiedStderr } = useCopyFeedback(false);

const deliveries = computed(() => presentDeliveries(props.run, scheduledTaskMessage));
const plannedText = computed(() => scheduledTime(props.run.planned_at));
const inspectorTitle = computed(() =>
  scheduledTaskMessage('scheduledTasks.inspector.title', { time: plannedText.value }));
const statusInfo = computed(() => runStatusText(props.run.status, scheduledTaskMessage));

const triggerLabel = computed(() => {
  if (props.run.trigger === 'manual') return scheduledTaskMessage('scheduledTasks.runs.manual');
  if (props.run.trigger === 'catch_up') return scheduledTaskMessage('scheduledTasks.runs.catchUp');
  return scheduledTaskMessage('scheduledTasks.runs.triggerSchedule');
});

const metaLine = computed(() => [
  triggerLabel.value,
  props.run.started_at === null
    ? ''
    : scheduledTaskMessage('scheduledTasks.runs.started', { time: scheduledTime(props.run.started_at) }),
].filter(Boolean).join(' · '));

const processPill = computed<{ readonly text: string; readonly tone: ScheduledTaskTone }>(() => {
  if (props.run.command_result) {
    return {
      text: describeScheduledCommandResult(props.run.command_result, currentLocale.value),
      tone: commandResultTone(props.run.command_result),
    };
  }
  return statusInfo.value;
});

const isCleanExit = computed(() =>
  props.run.command_result?.kind === 'exited' && props.run.command_result.exit_code === 0);

const resultNotice = computed(() => {
  if (!props.run.command_result) return null;
  if (props.run.status === 'interrupted' && props.run.reason) {
    return runReasonText(props.run.reason, scheduledTaskMessage);
  }
  return commandResultDescription(props.run.command_result, scheduledTaskMessage);
});

const showEditAction = computed(() => isCommandConfigError(props.run.command_result));

const exitCodeText = computed(() => {
  if (props.run.command_result?.kind === 'exited') {
    return String(props.run.command_result.exit_code);
  }
  return scheduledTaskMessage('scheduledTasks.inspector.notAvailable');
});

const durationText = computed(() => {
  if (props.run.started_at === null || props.run.ended_at === null) {
    return scheduledTaskMessage('scheduledTasks.inspector.notAvailable');
  }
  return formatCommandDuration(props.run.ended_at - props.run.started_at, scheduledTaskMessage);
});

const permissionText = computed(() => {
  const level = settingsMessage(PERMISSION_LEVEL_LABEL_KEYS[props.run.permission_level]);
  const { permission_raised_from: from } = props.run;
  return from
    ? scheduledTaskMessage('scheduledTasks.inspector.permissionRaised', { level, from: settingsMessage(PERMISSION_LEVEL_LABEL_KEYS[from]) })
    : level;
});

const reasonSummary = computed(() => {
  if (!props.run.reason) return '';
  if (props.run.command_result && (props.run.reason === 'run_failed' || props.run.status === 'interrupted')) return '';
  const text = runReasonText(props.run.reason, scheduledTaskMessage);
  return props.run.skipped_count > 1
    ? scheduledTaskMessage('scheduledTasks.runs.skippedTimes', { reason: text, count: props.run.skipped_count })
    : text;
});

const stderrText = computed(() => {
  const result = props.run.command_result;
  return result && 'stderr' in result && result.stderr ? result.stderr : null;
});

async function copyStderr(): Promise<void> {
  if (stderrText.value === null) return;
  try {
    await navigator.clipboard?.writeText(stderrText.value);
    markCopiedStderr(true);
  } catch (error: unknown) {
    console.warn('[scheduled-tasks] 复制标准错误摘要失败', error);
  }
}
</script>

<!-- 一个任务的设置与运行记录。操作结果都以 App Server 返回的任务为准写回 store。 -->
<template>
  <div class="scheduled-task-detail" :class="{ 'is-command': task.command }" data-testid="scheduled-task-detail">
    <LinkButton class="scheduled-task-detail__back" tone="muted" data-testid="scheduled-task-back" @click="emit('back')">
      <template #icon><ChevronIcon direction="left" class="scheduled-task-detail__back-icon" /></template>
      {{ scheduledTaskMessage('scheduledTasks.title') }}
    </LinkButton>

    <header class="scheduled-task-detail__header">
      <div class="scheduled-task-detail__heading">
        <h1 class="scheduled-task-detail__title">{{ task.name }}</h1>
        <p class="scheduled-task-detail__line">{{ summaryLine }}</p>
      </div>
      <div class="scheduled-task-detail__actions">
        <Switch
          class="scheduled-task-detail__switch"
          :model-value="task.enabled"
          :ariaLabel="scheduledTaskMessage(task.command ? 'scheduledTasks.detail.pauseTaskAria' : 'scheduledTasks.detail.enabled')"
          :disabled="task.state === 'finished' || busy"
          @update:model-value="setEnabled"
        />
        <BaseButton
          v-if="runningCommandRun"
          variant="secondary"
          size="md"
          :disabled="busy"
          data-testid="scheduled-task-stop-command"
          @click="controlCommand(runningCommandRun.id, 'stop')"
        >
          <template #icon><StopCircleIcon /></template>
          {{ scheduledTaskMessage('scheduledTasks.command.stop') }}
        </BaseButton>
        <BaseButton variant="secondary" size="md" :disabled="busy" data-testid="scheduled-task-run-now" @click="runNow">
          {{ scheduledTaskMessage('scheduledTasks.detail.runNow') }}
        </BaseButton>
        <BaseButton variant="secondary" size="md" data-testid="scheduled-task-edit" @click="emit('edit')">
          {{ scheduledTaskMessage('scheduledTasks.detail.edit') }}
        </BaseButton>
        <ScheduledTaskMoreMenu :actions="['delete']" @select="deleteOpen = true" />
      </div>
    </header>

    <div v-if="banner" class="scheduled-task-banner" :class="`is-${banner.tone}`" role="status" data-testid="scheduled-task-banner">
      <span>{{ banner.text }}</span>
      <div class="scheduled-task-banner__actions">
        <template v-if="banner.action.kind === 'command_approval' && awaitingApprovalCommandRun">
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="busy"
            data-testid="scheduled-task-banner-allow-once"
            @click="controlCommand(awaitingApprovalCommandRun.id, 'allow_once')"
          >
            {{ scheduledTaskMessage('scheduledTasks.command.allowOnceStandard') }}
          </BaseButton>
          <BaseButton
            variant="secondary"
            size="sm"
            :disabled="busy"
            data-testid="scheduled-task-banner-reject"
            @click="controlCommand(awaitingApprovalCommandRun.id, 'reject')"
          >
            {{ scheduledTaskMessage('scheduledTasks.command.reject') }}
          </BaseButton>
        </template>
        <BaseButton
          v-else-if="banner.action.kind !== 'command_approval'"
          variant="secondary"
          size="sm"
          :disabled="busy"
          @click="handleBannerAction(banner.action.kind)"
        >
          {{ banner.action.label }}
        </BaseButton>
      </div>
    </div>

    <section
      class="scheduled-task-brief"
      :aria-label="scheduledTaskMessage(task.command ? 'scheduledTasks.fact.command' : 'scheduledTasks.fact.prompt')"
    >
      <template v-if="task.command">
        <p class="scheduled-task-brief__prompt scheduled-command-mono" data-testid="scheduled-task-command-summary">
          {{ formatCommandLine(task.command) }}
        </p>
        <dl class="scheduled-task-brief__facts">
          <div v-for="fact in facts" :key="fact.label">
            <dt>{{ fact.label }}</dt>
            <dd
              :class="[fact.tone ? `is-${fact.tone}` : undefined, fact.mono ? 'scheduled-command-mono' : undefined]"
              :title="fact.value"
            >
              {{ fact.value }}
            </dd>
          </div>
        </dl>
        <div v-if="task.command.args.length > 0" class="scheduled-task-brief__args" data-testid="scheduled-task-command-args">
          <span class="scheduled-task-brief__args-label">{{ scheduledTaskMessage('scheduledTasks.fact.args') }}</span>
          <span class="scheduled-command-arg-chips">
            <code
              v-for="(arg, index) in task.command.args"
              :key="`${index}-${arg}`"
              class="scheduled-command-arg-chip"
            >{{ formatCommandArgForDisplay(arg) }}</code>
          </span>
        </div>
        <div class="scheduled-task-watch" data-testid="scheduled-task-watch-section">
          <div class="scheduled-task-watch__head">
            <div class="scheduled-task-watch__title-group">
              <span class="scheduled-task-watch__title">{{ scheduledTaskMessage('scheduledTasks.watch.detailTitle') }}</span>
              <span
                class="scheduled-command-pill"
                :class="`is-${watchStatusPresentation.tone}`"
                data-testid="scheduled-task-watch-status"
              >
                {{ watchStatusPresentation.text }}
              </span>
            </div>
            <BaseButton
              v-if="watchSupported"
              variant="ghost"
              size="sm"
              :disabled="busy"
              data-testid="scheduled-task-watch-toggle"
              @click="setWatchFolder(!task.watch_folder)"
            >
              {{ scheduledTaskMessage(task.watch_folder ? 'scheduledTasks.watch.turnOff' : 'scheduledTasks.watch.turnOn') }}
            </BaseButton>
          </div>
          <p
            v-if="task.watch_reason"
            class="scheduled-task-watch__reason"
            :class="`is-${watchStatusPresentation.tone}`"
            data-testid="scheduled-task-watch-reason"
          >
            {{ scheduledTaskMessage(`scheduledTasks.watch.reason.${task.watch_reason}`) }}
          </p>
          <p v-if="!watchSupported" class="scheduled-task-watch__note">
            {{ scheduledTaskMessage('scheduledTasks.watch.onceUnsupported') }}
          </p>
          <template v-else>
            <p class="scheduled-task-watch__note">
              {{ scheduledTaskMessage('scheduledTasks.watch.detailDir') }}
            </p>
            <p class="scheduled-task-watch__note" data-testid="scheduled-task-watch-control-hint">
              {{ scheduledTaskMessage('scheduledTasks.watch.detailControlHint') }}
            </p>
          </template>
        </div>
      </template>
      <template v-else>
        <p class="scheduled-task-brief__prompt">{{ task.prompt }}</p>
        <dl class="scheduled-task-brief__facts">
          <div v-for="fact in facts" :key="fact.label">
            <dt>{{ fact.label }}</dt>
            <dd :class="fact.tone ? `is-${fact.tone}` : undefined" :title="fact.value">{{ fact.value }}</dd>
          </div>
        </dl>
      </template>
      <p v-if="sourceText" class="scheduled-task-brief__source">{{ sourceText }}</p>
    </section>

    <ScheduledTaskRuns
      :task="task"
      :control-busy="busy"
      @open-conversation="emit('open-conversation', $event)"
      @runs-change="loadedRuns = $event"
      @control-command="(runId, action) => void controlCommand(runId, action)"
      @edit="emit('edit')"
    />

    <DeleteScheduledTaskDialog
      :visible="deleteOpen"
      :task="task"
      :busy="busy"
      @confirm="confirmDelete"
      @cancel="deleteOpen = false"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useHistoryTime } from '@app/localization';
import { describeSchedule, type ScheduledTask, type ScheduledTaskRun } from '@app/schemas/scheduled-tasks';
import { BaseButton, LinkButton, Switch } from '@linnya/renderer-ui';
import { ChevronIcon, StopCircleIcon } from '@linnya/renderer-ui/icons';
import {
  findUserAgentDirectoryPort,
  parseCustomAgentRuntimeId,
} from '@/domains/conversation/features/user-agents';
import { useSettingsLocalization } from '@/domains/settings/public';
import { formatCommandArgForDisplay, formatCommandLine } from '../functions/commandDraft';
import { presentWatchStatus, resolveTaskWatchStatus, supportsFolderWatch } from '../functions/folderWatch';
import { PERMISSION_LEVEL_LABEL_KEYS } from '../functions/permissionLevelMessages';
import {
  findActiveCommandRun,
  presentTaskState,
  resolveTaskBanner,
  type ScheduledTaskBannerAction,
} from '../functions/presentScheduledTask';
import { resolveScheduledTaskEffectivePermission } from '../functions/scheduledTaskAgentForm';
import DeleteScheduledTaskDialog from './DeleteScheduledTaskDialog.vue';
import ScheduledTaskMoreMenu from './ScheduledTaskMoreMenu.vue';
import ScheduledTaskRuns from './ScheduledTaskRuns.vue';
import { useDeletedAgentLabel } from './useDeletedAgentLabel';
import { useScheduledTaskActions } from './useScheduledTaskActions';
import { useScheduledTaskLocalization } from './useScheduledTaskLocalization';

interface FactItem {
  readonly label: string;
  readonly value: string;
  readonly tone?: 'error' | 'warning';
  readonly mono?: boolean;
}

const props = defineProps<{
  readonly task: ScheduledTask;
  readonly projectName: string | null;
  /** 模型 ID 到显示名；查不到为 null。 */
  readonly resolveModelName: (modelConfigId: string) => string | null;
}>();

const emit = defineEmits<{
  back: [];
  edit: [];
  deleted: [];
  'open-conversation': [conversationId: string];
}>();

const { currentLocale, scheduledTaskMessage } = useScheduledTaskLocalization();
const { now, scheduledTime } = useHistoryTime();
const { settingsMessage } = useSettingsLocalization();
const { busy, setEnabled, setWatchFolder, runNow, controlCommand, deleteTask } = useScheduledTaskActions(() => props.task);

const deleteOpen = ref(false);
const loadedRuns = ref<readonly ScheduledTaskRun[]>([]);
watch(() => props.task.id, () => {
  loadedRuns.value = [];
});

const userAgentDirectory = findUserAgentDirectoryPort();

const deletedAgentLabel = useDeletedAgentLabel(() => props.task);

const activeUserAgent = computed(() => {
  if (props.task.agent_unavailable || parseCustomAgentRuntimeId(props.task.agent) === null) return null;
  return userAgentDirectory.agents.value.find(entry => entry.agentId === props.task.agent) ?? null;
});

const modelFromAgent = computed(() => activeUserAgent.value?.model.kind === 'fixed');
const banner = computed(() => resolveTaskBanner(props.task, scheduledTaskMessage, {
  modelFromAgent: modelFromAgent.value,
}));
const watchSupported = computed(() =>
  supportsFolderWatch(props.task.command ? 'command' : 'agent', props.task.schedule.kind));
const watchStatus = computed(() => resolveTaskWatchStatus(props.task));
const watchStatusPresentation = computed(() => presentWatchStatus(watchStatus.value, scheduledTaskMessage));
const activeCommandRun = computed(() =>
  props.task.command ? findActiveCommandRun(loadedRuns.value, props.task.last_run) : null);
const runningCommandRun = computed(() =>
  activeCommandRun.value?.status === 'running' ? activeCommandRun.value : null);
const awaitingApprovalCommandRun = computed(() =>
  activeCommandRun.value?.status === 'awaiting_approval' ? activeCommandRun.value : null);

const summaryLine = computed(() => {
  const nextRun = props.task.next_run_at === null ? null : scheduledTime(props.task.next_run_at);
  return [
    describeSchedule(props.task.schedule, { locale: currentLocale.value, now: now.value }),
    presentTaskState(props.task, scheduledTaskMessage, nextRun).text,
  ].join(' · ');
});

const agentFact = computed<{ readonly value: string; readonly tone?: 'error' }>(() => {
  if (props.task.agent === 'default') {
    return { value: scheduledTaskMessage('scheduledTasks.agent.default') };
  }
  if (props.task.agent === 'research') {
    return { value: scheduledTaskMessage('scheduledTasks.agent.research') };
  }
  if (deletedAgentLabel.value !== null) return { value: deletedAgentLabel.value, tone: 'error' };
  if (activeUserAgent.value) {
    return { value: activeUserAgent.value.name };
  }
  if (!userAgentDirectory.ready.value) {
    return { value: scheduledTaskMessage('scheduledTasks.editor.loading') };
  }
  return { value: scheduledTaskMessage('scheduledTasks.agent.deletedUnknown') };
});

const modelName = computed(() => {
  const id = activeUserAgent.value?.model.kind === 'fixed'
    ? activeUserAgent.value.model.modelConfigId
    : props.task.model_config_id;
  if (id === null) return scheduledTaskMessage('scheduledTasks.model.default');
  return props.resolveModelName(id) ?? scheduledTaskMessage('scheduledTasks.model.unknown');
});

const effectivePermissionLevel = computed(() => resolveScheduledTaskEffectivePermission(
  props.task.permission_level,
  activeUserAgent.value?.permissionCap,
));

const facts = computed<readonly FactItem[]>(() => {
  const projectFact: FactItem = {
    label: scheduledTaskMessage('scheduledTasks.fact.project'),
    value: props.projectName ?? scheduledTaskMessage('scheduledTasks.group.unknownProject'),
  };
  const permissionFact: FactItem = {
    label: scheduledTaskMessage('scheduledTasks.fact.permission'),
    value: settingsMessage(PERMISSION_LEVEL_LABEL_KEYS[effectivePermissionLevel.value]),
    ...(effectivePermissionLevel.value === 'full_access' ? { tone: 'warning' as const } : {}),
  };
  const missedFact: FactItem = {
    label: scheduledTaskMessage('scheduledTasks.fact.missed'),
    value: scheduledTaskMessage(props.task.missed_policy === 'skip' ? 'scheduledTasks.missed.skip' : 'scheduledTasks.missed.runLatest'),
  };

  if (props.task.command) {
    return [
      projectFact,
      {
        label: scheduledTaskMessage('scheduledTasks.fact.execution'),
        value: scheduledTaskMessage('scheduledTasks.mode.command'),
      },
      {
        label: scheduledTaskMessage('scheduledTasks.fact.cwd'),
        value: props.task.command.cwd,
        mono: true,
      },
      {
        label: scheduledTaskMessage('scheduledTasks.fact.timeout'),
        value: scheduledTaskMessage('scheduledTasks.fact.timeoutValue', { seconds: props.task.command.timeout_seconds }),
      },
      permissionFact,
      missedFact,
    ];
  }

  return [
    projectFact,
    {
      label: scheduledTaskMessage('scheduledTasks.fact.agent'),
      ...agentFact.value,
    },
    {
      label: scheduledTaskMessage('scheduledTasks.fact.model'),
      value: modelName.value,
      ...(props.task.model_unavailable ? { tone: 'error' as const } : {}),
    },
    permissionFact,
    missedFact,
  ];
});

/** 自己建的不用说；Agent 建的写明来自哪段对话。 */
const sourceText = computed(() => {
  const source = props.task.source;
  if (source.kind === 'user') return '';
  return source.conversation_title === null
    ? scheduledTaskMessage('scheduledTasks.source.agentDeletedConversation')
    : scheduledTaskMessage('scheduledTasks.source.agent', { title: source.conversation_title });
});

function handleBannerAction(kind: Exclude<ScheduledTaskBannerAction, 'command_approval'>): void {
  switch (kind) {
    case 'open_approval': {
      const conversationId = props.task.last_run?.conversation_id;
      if (conversationId) emit('open-conversation', conversationId);
      return;
    }
    case 'resume':
      void setEnabled(true);
      return;
    case 'edit':
      emit('edit');
  }
}

async function confirmDelete(stopRunning: boolean): Promise<void> {
  if (!await deleteTask(stopRunning)) return;
  deleteOpen.value = false;
  emit('deleted');
}
</script>

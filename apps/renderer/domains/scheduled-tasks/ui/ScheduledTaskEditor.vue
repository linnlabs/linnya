<!--
  定时任务的表单：左边按执行方式填写 Agent 指令或本地命令，右边定时间。
  下次运行、月历上的运行日期与时间表校验一律问 App Server（previewSchedule），这里不推算。
-->
<template>
  <form class="scheduled-task-editor" novalidate @submit.prevent="save">
    <div class="scheduled-task-editor__left">
      <div class="scheduled-task-editor__mode-row">
        <OptionGroup
          v-model="executionMode"
          :options="modeOptions"
          :disabled="!isNew"
          :label="scheduledTaskMessage('scheduledTasks.editor.modeLabel')"
          data-testid="scheduled-task-execution-mode"
        />
      </div>

      <div class="scheduled-task-editor__brief">
        <CustomTextInput
          ref="nameInput"
          v-model="name"
          control-class="scheduled-task-editor__name"
          :bordered="false"
          :maxlength="SCHEDULED_TASK_NAME_MAX_CHARS"
          :placeholder="scheduledTaskMessage('scheduledTasks.editor.namePlaceholder')"
          :aria-label="scheduledTaskMessage('scheduledTasks.editor.name')"
          data-testid="scheduled-task-name"
        />
        <p v-if="nameError" class="scheduled-task-editor__error is-inset">{{ nameError }}</p>

        <template v-if="executionMode === 'command'">
          <ScheduledCommandFields
            :command-draft="commandDraft"
            :watch-folder="watchFolder"
            :watch-supported="watchFolderSupported"
            @patch="patchCommandDraft"
            @add-arg="addCommandArg"
            @update-arg="updateCommandArg"
            @remove-arg="removeCommandArg"
            @update:watch-folder="watchFolder = $event"
            v-model:expanded="commandDetailsOpen"
            :command-errors="commandErrors"
          />

          <div class="scheduled-task-editor__bar">
            <CustomSelect
              v-model="projectId"
              v-bind="barSelect"
              min-width="180px"
              :options="projectOptions"
              :disabled="!isNew"
              :trigger-aria-label="scheduledTaskMessage('scheduledTasks.editor.project')"
              :trigger-tooltip="scheduledTaskMessage('scheduledTasks.editor.project')"
            />
            <CustomSelect
              v-bind="barSelect"
              min-width="300px"
              :class="{ 'is-full-access': permissionLevel === 'full_access' }"
              :model-value="permissionLevel"
              :options="permissionOptions"
              :trigger-aria-label="scheduledTaskMessage('scheduledTasks.editor.permission')"
              :trigger-tooltip="scheduledTaskMessage('scheduledTasks.editor.permission')"
              data-testid="scheduled-task-permission"
              @update:model-value="chooseLevel"
            />
          </div>
        </template>

        <template v-else>
          <p v-if="promptError" class="scheduled-task-editor__error is-inset">{{ promptError }}</p>
          <CustomTextarea
            v-model="prompt"
            class="scheduled-task-editor__prompt-field"
            control-class="scheduled-task-editor__prompt"
            :bordered="false"
            :rows="6"
            :maxlength="SCHEDULED_TASK_PROMPT_MAX_CHARS"
            :placeholder="scheduledTaskMessage('scheduledTasks.editor.promptPlaceholder')"
            :aria-label="scheduledTaskMessage('scheduledTasks.editor.prompt')"
            data-testid="scheduled-task-prompt"
          />

          <div class="scheduled-task-editor__bar">
            <CustomSelect
              v-model="projectId"
              v-bind="barSelect"
              min-width="180px"
              :options="projectOptions"
              :disabled="!isNew"
              :trigger-aria-label="scheduledTaskMessage('scheduledTasks.editor.project')"
              :trigger-tooltip="scheduledTaskMessage('scheduledTasks.editor.project')"
            />
            <CustomSelect
              v-model="agent"
              v-bind="barSelect"
              min-width="220px"
              :display-text="agentDisplayText"
              :options="agentOptions"
              :class-names="agentSelectClassNames"
              :trigger-aria-label="scheduledTaskMessage('scheduledTasks.editor.agent')"
              :trigger-tooltip="scheduledTaskMessage('scheduledTasks.editor.agent')"
            />
            <span
              class="scheduled-task-editor__model-slot"
              :data-linnya-tooltip="formModel.locked ? formModel.tooltip : undefined"
            >
              <CustomSelect
                v-model="modelChoice"
                v-bind="barSelect"
                min-width="240px"
                option-label-overflow="ellipsis"
                :disabled="formModel.locked"
                :display-text="formModel.locked ? formModel.displayText : undefined"
                :options="modelOptions"
                :trigger-aria-label="scheduledTaskMessage('scheduledTasks.editor.model')"
                :trigger-tooltip="formModel.locked ? '' : scheduledTaskMessage('scheduledTasks.editor.model')"
              />
            </span>
            <CustomSelect
              v-bind="barSelect"
              min-width="300px"
              :class="{ 'is-full-access': effectivePermissionLevel === 'full_access' }"
              :model-value="effectivePermissionLevel"
              :options="permissionOptions"
              :trigger-aria-label="scheduledTaskMessage('scheduledTasks.editor.permission')"
              :trigger-tooltip="scheduledTaskMessage('scheduledTasks.editor.permission')"
              data-testid="scheduled-task-permission"
              @update:model-value="chooseLevel"
            />
          </div>
        </template>
      </div>
    </div>

    <div class="scheduled-task-editor__when">
      <template v-if="executionMode === 'command'">
        <CustomSelect
          :model-value="commandScheduleMode"
          use-portal-to-body
          :options="commandScheduleOptions"
          :trigger-aria-label="scheduledTaskMessage('scheduledTasks.schedule.commandPresetLabel')"
          data-testid="scheduled-task-command-frequency"
          @update:model-value="chooseCommandScheduleMode"
        />
        <RecurrenceFields
          v-if="commandScheduleMode === 'recurrence'"
          v-model="draft"
          :hourly-intervals="SCHEDULED_TASK_HOURLY_INTERVALS"
        />
      </template>
      <RecurrenceFields v-else v-model="draft" :hourly-intervals="SCHEDULED_TASK_HOURLY_INTERVALS" />

      <MonthCalendar
        v-model:month="displayMonth"
        :model-value="onceDate"
        :selectable="isOnceSchedule"
        :min-date="today"
        :is-marked="isOnceSchedule ? undefined : isRunDay"
        @update:model-value="date => patchDraft({ date: toLocalDate(date) })"
      />

      <p v-if="scheduleError" class="scheduled-task-editor__error" data-testid="scheduled-task-schedule-error">{{ scheduleError }}</p>
      <p v-else class="scheduled-task-editor__next" data-testid="scheduled-task-schedule-preview">{{ nextRunText }}</p>

      <div class="scheduled-task-editor__missed">
        <span>{{ scheduledTaskMessage('scheduledTasks.fact.missed') }}</span>
        <CustomSelect
          v-model="missedPolicy"
          use-portal-to-body
          :options="missedOptions"
          :trigger-aria-label="scheduledTaskMessage('scheduledTasks.fact.missed')"
        />
      </div>
    </div>

    <p v-if="saveError" class="scheduled-task-editor__error scheduled-task-editor__save-error" role="alert">{{ saveError }}</p>
  </form>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useHistoryTime } from '@app/localization';
import {
  describeSchedule,
  SCHEDULED_TASK_HOURLY_INTERVALS,
  SCHEDULED_TASK_NAME_MAX_CHARS,
  SCHEDULED_TASK_PROMPT_MAX_CHARS,
  type ScheduledTask,
  type ScheduledTaskAgent,
  type ScheduledTaskMissedPolicy,
  type ScheduledTaskPreviewScheduleResult,
} from '@app/schemas/scheduled-tasks';
import type { CommandPermissionLevel } from '@app/schemas/commands';
import {
  CustomSelect,
  CustomTextarea,
  CustomTextInput,
  localDateTimeToDate,
  MonthCalendar,
  OptionGroup,
  RecurrenceFields,
  useTimer,
  type CustomSelectOption,
  type OptionGroupItem,
} from '@linnya/renderer-ui';
import { FolderIcon, LinnyaIcon, MicroscopeIcon } from '@linnya/renderer-ui/icons';
import { requestConversationCommandPermission } from '@/app/workflows/command-permissions';
import {
  createGlyphAvatarIcon,
  findUserAgentDirectoryPort,
  parseCustomAgentRuntimeId,
} from '@/domains/conversation/features/user-agents';
import ScheduledCommandFields from './ScheduledCommandFields.vue';
import {
  buildConversationModelSelectOptions,
  listConversationModelNames,
  useModelCatalogReadModel,
  useModelPickerReadModel,
} from '@/domains/model-configuration';
import { confirmPermissionLevelExpansion, useSettingsLocalization } from '@/domains/settings/public';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store';
import { scheduledTasksClient } from '../adapters/scheduledTasksClient';
import type { ScheduledTaskMessageKey } from '../definitions/scheduledTaskMessages';
import {
  buildScheduledTaskAgentOptions,
  buildScheduledTaskPermissionOptions,
  resolveScheduledTaskEffectivePermission,
  resolveScheduledTaskFormModel,
} from '../functions/scheduledTaskAgentForm';
import {
  buildScheduledTaskCreatePayload,
  buildScheduledTaskUpdatePayload,
  createCommandDraft,
  validateCommandDraft,
  type CommandDraft,
  type CommandDraftErrors,
  type ScheduledTaskSaveInput,
  type TaskExecutionMode,
} from '../functions/commandDraft';
import { PERMISSION_LEVEL_DESCRIPTION_KEYS, PERMISSION_LEVEL_LABEL_KEYS } from '../functions/permissionLevelMessages';
import { resolveCommandWatchFolderForSave, supportsFolderWatch } from '../functions/folderWatch';
import { commandSaveFailureText } from '../functions/presentScheduledTask';
import {
  applyCommandScheduleMode,
  COMMAND_MINUTE_PRESETS,
  commandScheduleModeFromSchedule,
  createScheduleDraft,
  cronExpressionForMinutePreset,
  scheduleFromDraft,
  toLocalDate,
  toLocalMonthRange,
  type CommandScheduleMode,
  type ScheduleDraft,
} from '../functions/scheduleDraft';
import { useDeletedAgentLabel } from './useDeletedAgentLabel';
import { useScheduledTaskLocalization } from './useScheduledTaskLocalization';

const props = defineProps<{
  /** 为空是新建。 */
  readonly task: ScheduledTask | null;
  /** 新建时预选的项目。 */
  readonly defaultProjectId: string | null;
  /** 版本冲突后按新版本重开表单时，带上那句提示。 */
  readonly initialError?: string;
}>();

const emit = defineEmits<{
  saved: [task: ScheduledTask, created: boolean];
  /** 版本冲突：外层重读列表，表单按新版本重开。 */
  conflict: [];
}>();

const DEFAULT_MODEL = '';
const DEFAULT_AGENT_ICON = createGlyphAvatarIcon(LinnyaIcon);
const RESEARCH_AGENT_ICON = createGlyphAvatarIcon(MicroscopeIcon);

const { currentLocale, scheduledTaskMessage } = useScheduledTaskLocalization();
const { scheduledTime } = useHistoryTime();
const { settingsMessage } = useSettingsLocalization();
const projectsStore = useWorkspaceProjectsStore();
const modelPicker = useModelPickerReadModel();
const userAgentDirectory = findUserAgentDirectoryPort();

const isNew = computed(() => props.task === null);
/**
 * 打开表单时的版本。任务在别处被改（设置页降档、Agent 改任务、自动暂停）时 store 会推来新版本，
 * 保存必须仍拿打开时的版本去比，才能报冲突，而不是用表单里的旧值静默盖掉别处的修改。
 */
const baseRevision = props.task?.revision ?? 0;
let argIdSeq = 0;
const nextArgId = (): number => {
  argIdSeq += 1;
  return argIdSeq;
};

const executionMode = ref<TaskExecutionMode>(props.task?.command ? 'command' : 'agent');
const name = ref(props.task?.name ?? '');
const prompt = ref(props.task?.prompt ?? '');
const commandDraft = ref<CommandDraft>(createCommandDraft(props.task?.command, nextArgId));
const commandDetailsOpen = ref(false);
const watchFolder = ref<boolean>(props.task?.watch_folder ?? false);
const projectId = ref<string | null>(props.task?.project_id ?? props.defaultProjectId ?? projectsStore.projects[0]?.id ?? null);
const agent = ref<ScheduledTaskAgent>(props.task?.agent ?? 'default');
const modelChoice = ref<string>(props.task?.model_config_id ?? DEFAULT_MODEL);
const missedPolicy = ref<ScheduledTaskMissedPolicy>(props.task?.missed_policy ?? 'run_latest');
const draft = ref<ScheduleDraft>(createScheduleDraft(props.task?.schedule ?? null, new Date()));
const commandScheduleMode = ref<CommandScheduleMode>(
  commandScheduleModeFromSchedule(props.task?.schedule ?? null),
);

/** 全局档位：新建默认跟它一致，但最高到“标准”；完全访问必须手动选。 */
const globalLevel = ref<CommandPermissionLevel>('standard');
const permissionLevel = ref<CommandPermissionLevel>(props.task?.permission_level ?? 'standard');
const levelTouched = ref(false);
const nameInput = ref<InstanceType<typeof CustomTextInput> | null>(null);
onMounted(async () => {
  // 焦点进到弹窗里，键盘不会停在被盖住的页面上。
  nameInput.value?.focus();
  const result = await requestConversationCommandPermission({ kind: 'read', target: null });
  if (result.kind !== 'view') return;
  globalLevel.value = result.view.global_level;
  if (isNew.value && !levelTouched.value) {
    permissionLevel.value = result.view.global_level === 'full_access' ? 'standard' : result.view.global_level;
  }
});

function patchDraft(patch: Partial<ScheduleDraft>): void {
  draft.value = { ...draft.value, ...patch };
}

function patchCommandDraft(patch: Partial<CommandDraft>): void {
  commandDraft.value = { ...commandDraft.value, ...patch };
}

function addCommandArg(): void {
  patchCommandDraft({ args: [...commandDraft.value.args, { id: nextArgId(), value: '' }] });
}

function updateCommandArg(id: number, value: string): void {
  patchCommandDraft({
    args: commandDraft.value.args.map(arg => (arg.id === id ? { ...arg, value } : arg)),
  });
}

function removeCommandArg(id: number): void {
  patchCommandDraft({ args: commandDraft.value.args.filter(arg => arg.id !== id) });
}

function chooseCommandScheduleMode(next: CommandScheduleMode): void {
  commandScheduleMode.value = next;
  if (next !== 'recurrence') {
    draft.value = applyCommandScheduleMode(draft.value, next);
  }
}

const modeOptions = computed<OptionGroupItem<TaskExecutionMode>[]>(() => [
  { value: 'agent', label: scheduledTaskMessage('scheduledTasks.editor.modeAgent') },
  { value: 'command', label: scheduledTaskMessage('scheduledTasks.editor.modeCommand') },
]);

const commandScheduleOptions = computed<CustomSelectOption<CommandScheduleMode>[]>(() => [
  ...COMMAND_MINUTE_PRESETS.map(minutes => {
    const value = `every_${minutes}m` as const;
    const schedule = { kind: 'cron', expression: cronExpressionForMinutePreset(value) } as const;
    return { value, text: describeSchedule(schedule, { locale: currentLocale.value }) };
  }),
  {
    value: 'recurrence',
    text: scheduledTaskMessage('scheduledTasks.schedule.otherRecurrence'),
  },
]);

const today = new Date();
const isOnceSchedule = computed(() =>
  (executionMode.value === 'agent' || commandScheduleMode.value === 'recurrence') && draft.value.kind === 'once',
);
const watchFolderSupported = computed(() =>
  supportsFolderWatch(executionMode.value, isOnceSchedule.value ? 'once' : draft.value.kind),
);
/** 只有“仅一次”在月历上选日子；其余方式月历只标出会运行的日子。 */
const onceDate = computed(() => (isOnceSchedule.value ? localDateTimeToDate(draft.value.date, '00:00') : null));

/** 任务框底部一排选择器的共同写法：只有文字，与对话输入框一致。 */
const barSelect = {
  variant: 'minimal',
  bordered: false,
  fontSize: '12px',
  usePortalToBody: true,
  showSelectedCheckmark: true,
  classNames: { trigger: 'scheduled-task-editor__bar-trigger', arrowIcon: 'scheduled-task-editor__bar-arrow' },
} as const;

const agentSelectClassNames = {
  ...barSelect.classNames,
  options: 'scheduled-task-agent-options',
  submenu: 'scheduled-task-agent-submenu',
  option: 'scheduled-task-agent-option',
} as const;

const deletedAgentLabel = useDeletedAgentLabel(() => props.task);

const isWaitingForAgentDirectory = computed(() => (
  parseCustomAgentRuntimeId(agent.value) !== null && !userAgentDirectory.ready.value
));

const agentDisplayText = computed(() => (
  isWaitingForAgentDirectory.value
    ? scheduledTaskMessage('scheduledTasks.editor.loading')
    : undefined
));

const selectedUserAgent = computed(() => {
  if (executionMode.value === 'command') return null;
  if (parseCustomAgentRuntimeId(agent.value) === null) return null;
  if (props.task?.agent_unavailable && agent.value === props.task.agent) return null;
  return userAgentDirectory.agents.value.find(entry => entry.agentId === agent.value) ?? null;
});

const projectOptions = computed<CustomSelectOption<string>[]>(() =>
  projectsStore.projects.map(project => ({ text: project.name, value: project.id })));

const agentOptions = computed<CustomSelectOption<ScheduledTaskAgent>[]>(() => {
  const deletedAgent = props.task && deletedAgentLabel.value !== null && userAgentDirectory.ready.value
    ? { value: props.task.agent, label: deletedAgentLabel.value }
    : null;
  return buildScheduledTaskAgentOptions({
    agents: userAgentDirectory.agents.value,
    projects: userAgentDirectory.projects.value,
    projectId: projectId.value,
    deletedAgent,
    labels: {
      agentDefault: scheduledTaskMessage('scheduledTasks.editor.agentDefault'),
      agentResearch: scheduledTaskMessage('scheduledTasks.editor.agentResearch'),
      otherProjectsSubmenu: scheduledTaskMessage('scheduledTasks.editor.agentOtherProjects'),
    },
    icons: {
      defaultIcon: DEFAULT_AGENT_ICON,
      researchIcon: RESEARCH_AGENT_ICON,
      otherProjectsIcon: FolderIcon,
      avatarClassName: 'input-action-menu-option-avatar',
      folderClassName: 'input-action-menu-option-folder',
    },
  });
});

const modelCatalog = useModelCatalogReadModel();
function catalogModelName(modelConfigId: string): string | null {
  return modelCatalog.models.value.find(model => model.id === modelConfigId)?.display_name ?? null;
}

const formModel = computed(() => resolveScheduledTaskFormModel({
  selectedAgent: selectedUserAgent.value,
  pickerSnapshot: modelPicker.snapshot.value,
  resolveCatalogModelName: catalogModelName,
  labels: {
    fixedByAgent: agentName => scheduledTaskMessage('scheduledTasks.editor.modelFixedByAgent', { name: agentName }),
    loading: scheduledTaskMessage('scheduledTasks.editor.loading'),
    modelUnavailable: scheduledTaskMessage('scheduledTasks.editor.modelUnavailable'),
  },
}));

const modelOptions = computed(() => {
  const options = buildConversationModelSelectOptions({
    snapshot: modelPicker.snapshot.value,
    labels: {
      providerGroup: settingsMessage('settings.modelGroups.provider'),
      customGroup: settingsMessage('settings.modelGroups.custom'),
      unavailable: settingsMessage('settings.modelPicker.runtimeUnavailable'),
    },
  });
  // 正式供应商的模型在品牌的子菜单里，只查一级选项会把它们误判成“不在列表里”。
  const known = listConversationModelNames(modelPicker.snapshot.value).has(modelChoice.value);
  return [
    { text: scheduledTaskMessage('scheduledTasks.model.default'), value: DEFAULT_MODEL },
    ...(modelChoice.value !== DEFAULT_MODEL && !known
      // 选择器里没有、但目录里仍在的模型照样显示名字，真删了才说“已删除”。
      ? [{ text: catalogModelName(modelChoice.value) ?? scheduledTaskMessage('scheduledTasks.model.unknown'), value: modelChoice.value, disabled: true }]
      : []),
    ...options,
  ];
});

function levelLabel(level: CommandPermissionLevel): string {
  return settingsMessage(PERMISSION_LEVEL_LABEL_KEYS[level]);
}
function levelDescription(level: CommandPermissionLevel): string {
  return settingsMessage(PERMISSION_LEVEL_DESCRIPTION_KEYS[level]);
}

const effectivePermissionLevel = computed<CommandPermissionLevel>(() => resolveScheduledTaskEffectivePermission(
  permissionLevel.value,
  selectedUserAgent.value?.permissionCap,
));

const permissionOptions = computed<CustomSelectOption<CommandPermissionLevel>[]>(() => buildScheduledTaskPermissionOptions({
  selectedAgent: selectedUserAgent.value,
  levelLabel,
  levelDescription,
  exceedsCapReason: agentName => scheduledTaskMessage('scheduledTasks.editor.permissionExceedsAgentCap', { name: agentName }),
}));

const missedOptions = computed<CustomSelectOption<ScheduledTaskMissedPolicy>[]>(() => [
  {
    value: 'run_latest',
    text: scheduledTaskMessage('scheduledTasks.missed.runLatest'),
    description: scheduledTaskMessage('scheduledTasks.editor.missedRunLatestHint'),
  },
  { value: 'skip', text: scheduledTaskMessage('scheduledTasks.missed.skip') },
]);

async function chooseLevel(next: CommandPermissionLevel): Promise<void> {
  levelTouched.value = true;
  if (next === 'full_access' && effectivePermissionLevel.value !== 'full_access') {
    const confirmed = await confirmPermissionLevelExpansion(settingsMessage, 'full_access', {
      title: scheduledTaskMessage('scheduledTasks.editor.fullAccessTitle'),
      riskAppendix: scheduledTaskMessage(
        executionMode.value === 'command'
          ? 'scheduledTasks.editor.fullAccessWarningCommand'
          : 'scheduledTasks.editor.fullAccessWarning',
      ),
    });
    if (!confirmed) return;
  }
  permissionLevel.value = next;
}

// 完全访问的确认语对应特定执行方式。切换后恢复标准，避免把旧确认用于另一种执行方式。
watch(executionMode, () => {
  if (permissionLevel.value === 'full_access') permissionLevel.value = 'standard';
});

// ---- 时间表：随改随问 App Server ----

const preview = ref<ScheduledTaskPreviewScheduleResult | null>(null);
const displayMonth = ref<Date | null>(null);
let previewSeq = 0;
// 随改随问做防抖；useTimer 在组件卸载时自动取消。
const previewTimer = useTimer();

watch(
  [draft, executionMode],
  ([nextDraft, mode], previous) => {
    const previousMode = previous?.[1];
    if (mode === 'command' && previousMode !== undefined && previousMode !== 'command') {
      commandScheduleMode.value = commandScheduleModeFromSchedule(scheduleFromDraft(nextDraft));
    }
    previewTimer.start(() => void runPreview().then(showNextRunMonth), 150);
  },
  { immediate: true },
);
watch(() => (displayMonth.value ? toLocalMonthRange(displayMonth.value).from : null), (_month, previous) => {
  if (previous && !isOnceSchedule.value) void runPreview();
});
onBeforeUnmount(() => {
  previewSeq += 1;
});

async function runPreview(): Promise<ScheduledTaskPreviewScheduleResult | null> {
  const seq = ++previewSeq;
  const schedule = scheduleFromDraft(draft.value);
  if (schedule.kind === 'cron' && schedule.expression === '') {
    preview.value = { ok: false, code: 'invalid_expression', message: 'empty expression' };
    return preview.value;
  }
  try {
    const result = await scheduledTasksClient.previewSchedule({
      ...(executionMode.value === 'command' ? { execution: 'command' as const } : {}),
      schedule,
      ...(schedule.kind !== 'once' && displayMonth.value ? { run_days_in: toLocalMonthRange(displayMonth.value) } : {}),
    });
    if (seq === previewSeq) preview.value = result;
    return result;
  } catch (error: unknown) {
    console.warn('[scheduled-tasks] 检查时间失败', error);
    if (seq === previewSeq) preview.value = null;
    return null;
  }
}

/** 改了时间表后，月历翻到下次运行所在的月份；用户自己翻月时不干预。 */
function showNextRunMonth(result: ScheduledTaskPreviewScheduleResult | null): void {
  const next = result?.ok && !isOnceSchedule.value ? result.next_runs[0] : undefined;
  if (next !== undefined) displayMonth.value = new Date(next);
}

const runDays = computed(() => new Set(preview.value?.ok ? preview.value.run_days ?? [] : []));
function isRunDay(date: Date): boolean {
  return runDays.value.has(toLocalDate(date));
}

// 新增错误码时这里会类型报错，不会静默显示空提示。
const SCHEDULE_ERROR_MESSAGES = {
  invalid_expression: 'scheduledTasks.scheduleError.invalidExpression',
  too_frequent: 'scheduledTasks.scheduleError.tooFrequent',
  in_the_past: 'scheduledTasks.scheduleError.inThePast',
  never_runs: 'scheduledTasks.scheduleError.neverRuns',
} as const satisfies Record<Extract<ScheduledTaskPreviewScheduleResult, { ok: false }>['code'], ScheduledTaskMessageKey>;

const scheduleError = computed(() => {
  const result = preview.value;
  if (!result || result.ok) return '';
  if (result.code === 'too_frequent' && executionMode.value === 'command') {
    return scheduledTaskMessage('scheduledTasks.scheduleError.tooFrequentCommand');
  }
  return scheduledTaskMessage(SCHEDULE_ERROR_MESSAGES[result.code]);
});

const nextRunText = computed(() => {
  const next = preview.value?.ok ? preview.value.next_runs[0] : undefined;
  return next === undefined ? '' : scheduledTaskMessage('scheduledTasks.state.scheduled', { time: scheduledTime(next) });
});

// ---- 保存 ----

const attempted = ref(false);
const saving = ref(false);
const saveError = ref(props.initialError ?? '');
const nameError = computed(() => (
  attempted.value && !name.value.trim() ? scheduledTaskMessage('scheduledTasks.editor.nameRequired') : ''
));
const promptError = computed(() => (
  attempted.value && executionMode.value === 'agent' && !prompt.value.trim()
    ? scheduledTaskMessage('scheduledTasks.editor.promptRequired')
    : ''
));
const commandValidation = computed(() => validateCommandDraft(commandDraft.value));
const commandErrors = computed<CommandDraftErrors>(() => {
  if (!attempted.value || executionMode.value !== 'command' || commandValidation.value.ok) return {};
  return commandValidation.value.errors;
});

async function save(): Promise<void> {
  if (saving.value) return;
  attempted.value = true;
  saveError.value = '';
  if (nameError.value || !projectId.value) return;

  let saveInput: ScheduledTaskSaveInput;
  if (executionMode.value === 'command') {
    const validated = commandValidation.value;
    if (!validated.ok) {
      if (validated.hasDetailsError) commandDetailsOpen.value = true;
      return;
    }
    const schedule = scheduleFromDraft(draft.value);
    const watchFolderForSave = resolveCommandWatchFolderForSave({
      watchFolder: watchFolder.value,
      scheduleKind: schedule.kind,
      previousWatchFolder: props.task?.watch_folder,
    });
    saveInput = {
      mode: 'command',
      name: name.value.trim(),
      command: validated.command,
      schedule,
      missedPolicy: missedPolicy.value,
      permissionLevel: permissionLevel.value,
      ...(watchFolderForSave !== undefined ? { watchFolder: watchFolderForSave } : {}),
    };
  } else {
    if (promptError.value) return;
    saveInput = {
      mode: 'agent',
      name: name.value.trim(),
      prompt: prompt.value.trim(),
      agent: agent.value,
      modelConfigId: modelChoice.value === DEFAULT_MODEL ? null : modelChoice.value,
      schedule: scheduleFromDraft(draft.value),
      missedPolicy: missedPolicy.value,
      permissionLevel: effectivePermissionLevel.value,
    };
  }

  saving.value = true;
  try {
    // 保存前用当前草稿再问一次，避免拿着几百毫秒前的结果放行。
    const checked = await runPreview();
    if (!checked) saveError.value = scheduledTaskMessage('scheduledTasks.editor.checkFailed');
    if (!checked?.ok) return;
    const result = props.task
      ? await scheduledTasksClient.update(buildScheduledTaskUpdatePayload(props.task.id, baseRevision, saveInput))
      : await scheduledTasksClient.create(buildScheduledTaskCreatePayload(projectId.value, saveInput));
    if (result.ok) {
      emit('saved', result.task, props.task === null);
      return;
    }
    if (result.code === 'revision_conflict') {
      saveError.value = scheduledTaskMessage('scheduledTasks.editor.revisionConflict');
      emit('conflict');
      return;
    }
    if (result.code === 'agent_unavailable') {
      saveError.value = scheduledTaskMessage('scheduledTasks.editor.agentUnavailable');
      return;
    }
      saveError.value = scheduledTaskMessage('scheduledTasks.editor.saveFailed', {
      reason: commandSaveFailureText(result, scheduledTaskMessage) ?? result.message,
    });
  } catch (error: unknown) {
    console.warn('[scheduled-tasks] 保存失败', error);
    saveError.value = scheduledTaskMessage('scheduledTasks.editor.saveFailed', { reason: String(error) });
  } finally {
    saving.value = false;
  }
}

// 操作按钮在弹窗底部，由外层触发保存。
defineExpose({ save, saving });
</script>

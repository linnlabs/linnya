<!--
  选中任务的运行记录：计划时刻倒序，按页往前取；收到“有变化”推送时重读第一页。
  Agent 任务点击行打开对应对话；本地命令任务点击行在下方展示进程结果、待批准命令与控制操作。
-->
<template>
  <section class="scheduled-task-runs" :aria-label="scheduledTaskMessage('scheduledTasks.runs.title')">
    <header class="scheduled-task-runs__header">
      <h2 class="scheduled-task-runs__title">{{ scheduledTaskMessage('scheduledTasks.runs.title') }}</h2>
      <span v-if="statsLine" class="scheduled-task-runs__stats">{{ statsLine }}</span>
    </header>

    <p v-if="loadFailed && runs.length === 0" class="scheduled-task-runs__empty">
      {{ scheduledTaskMessage('scheduledTasks.loadFailed') }}
      <LinkButton tone="accent" underline="hover" @click="reload">{{ scheduledTaskMessage('scheduledTasks.retry') }}</LinkButton>
    </p>
    <p v-else-if="loaded && runs.length === 0" class="scheduled-task-runs__empty">
      {{ scheduledTaskMessage('scheduledTasks.runs.empty') }}
    </p>

    <component
      :is="item.clickable ? 'button' : 'div'"
      v-for="item in rows"
      :key="item.run.id"
      :type="item.clickable ? 'button' : undefined"
      class="scheduled-task-run"
      :class="{
        'is-unread': item.run.unread,
        'is-selected': isCommand && item.run.id === selectedRunId,
      }"
      :aria-pressed="isCommand ? item.run.id === selectedRunId : undefined"
      :data-run-trigger="item.run.trigger"
      data-testid="scheduled-task-run"
      @click="handleRowClick(item.run)"
    >
      <span class="scheduled-task-run__time">{{ item.plannedText }}</span>
      <span class="scheduled-task-run__result" :class="`is-${item.tone}`" :title="item.resultText">{{ item.resultText }}</span>
      <span class="scheduled-task-run__level" :class="{ 'is-full-access': item.run.permission_level === 'full_access' }">{{ item.levelText }}</span>
      <span class="scheduled-task-run__tokens">{{ item.trailingText }}</span>
      <ChevronIcon v-if="item.clickable" direction="right" class="scheduled-task-run__go" />
    </component>

    <LinkButton
      v-if="hasMore"
      class="scheduled-task-runs__more"
      tone="muted"
      :disabled="loadingMore"
      @click="loadMore"
    >{{ scheduledTaskMessage('scheduledTasks.runs.loadMore') }}</LinkButton>

    <ScheduledCommandRunInspector
      v-if="isCommand && selectedCommandRun"
      :run="selectedCommandRun"
      :control-busy="controlBusy"
      @control-command="(runId, action) => emit('control-command', runId, action)"
      @edit="emit('edit')"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { formatStorageBytes, useHistoryTime } from '@app/localization';
import type { CommandPermissionLevel } from '@app/schemas/commands';
import type { ScheduledCommandControl, ScheduledTask, ScheduledTaskRun } from '@app/schemas/scheduled-tasks';
import { LinkButton } from '@linnya/renderer-ui';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import { useSettingsLocalization } from '@/domains/settings/public';
import { scheduledTasksClient } from '../adapters/scheduledTasksClient';
import { PERMISSION_LEVEL_LABEL_KEYS } from '../functions/permissionLevelMessages';
import {
  pickDefaultSelectedCommandRunId,
  presentCommandRunBadge,
  presentRun,
} from '../functions/presentScheduledTask';
import { useScheduledTasksStore } from '../store/scheduledTasksStore';
import ScheduledCommandRunInspector from './ScheduledCommandRunInspector.vue';
import { useScheduledTaskLocalization } from './useScheduledTaskLocalization';

const PAGE_SIZE = 20;

const props = withDefaults(defineProps<{
  readonly task: ScheduledTask;
  readonly controlBusy?: boolean;
}>(), {
  controlBusy: false,
});

const emit = defineEmits<{
  'open-conversation': [conversationId: string];
  'runs-change': [runs: readonly ScheduledTaskRun[]];
  'control-command': [runId: string, action: ScheduledCommandControl['action']];
  edit: [];
}>();

const { currentLocale, scheduledTaskMessage } = useScheduledTaskLocalization();
const { settingsMessage } = useSettingsLocalization();
const { scheduledTime } = useHistoryTime();
const store = useScheduledTasksStore();

const isCommand = computed(() => props.task.command !== undefined);
const runs = ref<readonly ScheduledTaskRun[]>([]);
const selectedRunId = ref<string | null>(null);
const hasMore = ref(false);
const loaded = ref(false);
const loadFailed = ref(false);
const loadingMore = ref(false);
let seq = 0;

function syncCommandSelection(nextRuns: readonly ScheduledTaskRun[], previousHead?: string): void {
  if (!isCommand.value) {
    selectedRunId.value = null;
    return;
  }
  selectedRunId.value = pickDefaultSelectedCommandRunId(nextRuns, selectedRunId.value, previousHead);
}

async function reload(): Promise<void> {
  const current = ++seq;
  loadFailed.value = false;
  try {
    // 已经往前翻过的页数保留，推送刷新时不把用户看着的记录收回去。
    const limit = Math.min(100, Math.max(PAGE_SIZE, runs.value.length));
    const result = await scheduledTasksClient.runs({ task_id: props.task.id, limit });
    if (current !== seq) return;
    const previousHead = runs.value[0]?.id;
    runs.value = result.runs;
    hasMore.value = result.has_more;
    loaded.value = true;
    syncCommandSelection(result.runs, previousHead);
    emit('runs-change', result.runs);
  } catch (error: unknown) {
    if (current !== seq) return;
    console.warn('[scheduled-tasks] 读取运行记录失败', error);
    loadFailed.value = true;
  }
}

async function loadMore(): Promise<void> {
  const last = runs.value[runs.value.length - 1];
  if (!last || loadingMore.value) return;
  const current = seq;
  loadingMore.value = true;
  try {
    const result = await scheduledTasksClient.runs({
      task_id: props.task.id,
      before_planned_at: last.planned_at,
      limit: PAGE_SIZE,
    });
    if (current !== seq) return;
    runs.value = [...runs.value, ...result.runs];
    hasMore.value = result.has_more;
    syncCommandSelection(runs.value);
    emit('runs-change', runs.value);
  } catch (error: unknown) {
    console.warn('[scheduled-tasks] 读取更早的运行记录失败', error);
  } finally {
    loadingMore.value = false;
  }
}

watch(() => props.task.id, () => {
  runs.value = [];
  selectedRunId.value = null;
  hasMore.value = false;
  loaded.value = false;
  emit('runs-change', []);
  void reload();
}, { immediate: true });
watch(() => store.changeSeq, () => { void reload(); });

const statsText = computed(() => (props.task.storage_bytes !== null && props.task.storage_bytes > 0
  ? scheduledTaskMessage('scheduledTasks.runs.stats', {
    count: props.task.run_count,
    size: formatStorageBytes(props.task.storage_bytes, currentLocale.value),
  })
  : scheduledTaskMessage('scheduledTasks.runs.statsCountOnly', { count: props.task.run_count })));

const statsLine = computed(() => {
  const parts: string[] = [];
  if (props.task.run_count > 0) parts.push(statsText.value);
  if (isCommand.value && runs.value.length > 0) {
    parts.push(scheduledTaskMessage('scheduledTasks.runs.clickToInspect'));
  }
  return parts.join(' · ');
});

const selectedCommandRun = computed<ScheduledTaskRun | null>(() => {
  if (!isCommand.value || selectedRunId.value === null) return null;
  return runs.value.find(run => run.id === selectedRunId.value) ?? runs.value[0] ?? null;
});

function levelText(level: CommandPermissionLevel): string {
  return settingsMessage(PERMISSION_LEVEL_LABEL_KEYS[level]);
}

function handleRowClick(run: ScheduledTaskRun): void {
  if (isCommand.value) {
    selectedRunId.value = run.id;
    return;
  }
  if (run.conversation_id) emit('open-conversation', run.conversation_id);
}

const rows = computed(() => {
  const numberFormat = new Intl.NumberFormat(currentLocale.value);
  return runs.value.map(run => {
    const presentation = presentRun(run, scheduledTaskMessage, currentLocale.value);
    const clickable = isCommand.value || Boolean(run.conversation_id);
    return {
      run,
      clickable,
      tone: presentation.tone,
      plannedText: scheduledTime(run.planned_at),
      resultText: [
        presentation.triggerText,
        presentation.lateStartAt === null
          ? ''
          : scheduledTaskMessage('scheduledTasks.runs.started', { time: scheduledTime(presentation.lateStartAt) }),
        presentation.resultText,
      ].filter(Boolean).join(' · '),
      // 只在这次运行的权限和任务现在的不一样时才写，避免每行重复。
      levelText: run.permission_level === props.task.permission_level ? '' : levelText(run.permission_level),
      trailingText: isCommand.value
        ? presentCommandRunBadge(run, scheduledTaskMessage, currentLocale.value)
        : run.total_tokens
          ? scheduledTaskMessage('scheduledTasks.runs.tokens', { count: numberFormat.format(run.total_tokens) })
          : '',
    };
  });
});
</script>

<!-- 列表里的一行：点整行打开详情；指到或聚焦时，右边的下次运行换成开关和更多。 -->
<template>
  <div class="scheduled-task-row" :class="{ 'is-off': !task.enabled && task.state !== 'awaiting_enable' }">
    <button type="button" class="scheduled-task-row__open" data-testid="scheduled-task-row" @click="emit('open')">
      <span class="scheduled-task-row__main">
        <span class="scheduled-task-row__name">
          <span class="scheduled-task-row__title">{{ task.name }}</span>
          <StatusBadge v-if="task.command" :label="scheduledTaskMessage('scheduledTasks.mode.command')" />
          <span
            v-if="watchTag"
            class="scheduled-command-pill"
            :class="`is-${watchTag.tone}`"
            data-testid="scheduled-task-row-watch"
          >
            {{ watchTag.text }}
          </span>
          <span v-if="effectivePermission === 'full_access'" class="scheduled-task-tag">
            {{ scheduledTaskMessage('scheduledTasks.tag.fullAccess') }}
          </span>
        </span>
        <span class="scheduled-task-row__meta">{{ metaText }}</span>
      </span>
      <span v-if="task.unread_count > 0" class="scheduled-task-row__unread">
        {{ scheduledTaskMessage('scheduledTasks.list.unread', { count: task.unread_count }) }}
      </span>
      <span class="scheduled-task-row__next" :class="`is-${state.tone}`">{{ state.text }}</span>
    </button>
    <span class="scheduled-task-row__actions">
      <Switch
        :model-value="task.enabled"
        :ariaLabel="scheduledTaskMessage('scheduledTasks.list.enable', { name: task.name })"
        :disabled="task.state === 'finished' || busy"
        @update:model-value="setEnabled"
      />
      <ScheduledTaskMoreMenu :actions="['run', 'edit', 'delete']" @select="handleAction" />
    </span>
    <DeleteScheduledTaskDialog
      :visible="deleteOpen"
      :task="task"
      :busy="busy"
      @confirm="deleteTask"
      @cancel="deleteOpen = false"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useHistoryTime } from '@app/localization';
import { describeSchedule, type ScheduledTask } from '@app/schemas/scheduled-tasks';
import { StatusBadge, Switch } from '@linnya/renderer-ui';
import { formatCommandTarget } from '../functions/commandDraft';
import { presentWatchStatus, resolveTaskWatchStatus } from '../functions/folderWatch';
import {
  presentTaskState,
  type ScheduledTaskPresentation,
} from '../functions/presentScheduledTask';
import { findUserAgentDirectoryPort } from '@/domains/conversation/features/user-agents';
import { resolveScheduledTaskEffectivePermission } from '../functions/scheduledTaskAgentForm';
import DeleteScheduledTaskDialog from './DeleteScheduledTaskDialog.vue';
import ScheduledTaskMoreMenu, { type ScheduledTaskMenuAction } from './ScheduledTaskMoreMenu.vue';
import { useScheduledTaskActions } from './useScheduledTaskActions';
import { useScheduledTaskLocalization } from './useScheduledTaskLocalization';

const props = defineProps<{ readonly task: ScheduledTask }>();
const emit = defineEmits<{ open: []; edit: [] }>();

const { currentLocale, scheduledTaskMessage } = useScheduledTaskLocalization();
const { now, scheduledTime } = useHistoryTime();
const { busy, setEnabled, runNow, deleteTask } = useScheduledTaskActions(() => props.task);

const deleteOpen = ref(false);
const userAgents = findUserAgentDirectoryPort().agents;
/** 与详情一致：标签只提醒实际会生效的权限，Agent 上限更低时不再标“完全访问”。 */
const effectivePermission = computed(() => resolveScheduledTaskEffectivePermission(
  props.task.permission_level,
  userAgents.value.find(entry => entry.agentId === props.task.agent)?.permissionCap,
));
const scheduleText = computed(() =>
  describeSchedule(props.task.schedule, { locale: currentLocale.value, now: now.value }));
const metaText = computed(() => (
  props.task.command
    ? `${scheduleText.value} · ${formatCommandTarget(props.task.command)}`
    : scheduleText.value
));
const watchTag = computed<ScheduledTaskPresentation | null>(() => {
  if (!props.task.command || !props.task.watch_folder) return null;
  const status = resolveTaskWatchStatus(props.task);
  if (status === 'off') return null;
  const presented = presentWatchStatus(status, scheduledTaskMessage);
  return {
    text: scheduledTaskMessage('scheduledTasks.watch.listTagWithStatus', { status: presented.text }),
    tone: presented.tone,
  };
});
/** 列头已经写了“下次运行”，排好时间的任务这里只写时刻；模型不可用时写明，到点会失败。 */
const state = computed<ScheduledTaskPresentation>(() => {
  if (props.task.state !== 'scheduled') return presentTaskState(props.task, scheduledTaskMessage, null);
  if (props.task.model_unavailable) return { text: scheduledTaskMessage('scheduledTasks.runReason.modelUnavailable'), tone: 'error' };
  return props.task.next_run_at === null
    ? presentTaskState(props.task, scheduledTaskMessage, null)
    : { text: scheduledTime(props.task.next_run_at), tone: 'neutral' };
});

function handleAction(action: ScheduledTaskMenuAction): void {
  if (action === 'run') void runNow();
  else if (action === 'edit') emit('edit');
  else deleteOpen.value = true;
}
</script>

import { computed, ref, watch, type ComputedRef } from 'vue';
import type { ScheduledTask } from '@app/schemas/scheduled-tasks';
import { findUserAgentDirectoryPort } from '@/domains/conversation/features/user-agents';
import { useScheduledTaskLocalization } from './useScheduledTaskLocalization';

/**
 * 任务所用的 Agent 已删除时显示什么；没有删除时为 null。
 * 是否删除只看后端给的 `agent_unavailable`；名录里已没有它，名字要另查，查到前先写“已删除的 Agent”。
 */
export function useDeletedAgentLabel(readTask: () => ScheduledTask | null): ComputedRef<string | null> {
  const { scheduledTaskMessage } = useScheduledTaskLocalization();
  const directory = findUserAgentDirectoryPort();
  const deletedAgentId = computed(() => {
    const task = readTask();
    return task?.agent_unavailable ? task.agent : null;
  });
  const name = ref<string | null>(null);

  watch(deletedAgentId, (agentId, _previous, onCleanup) => {
    name.value = null;
    if (agentId === null) return;
    let current = true;
    onCleanup(() => { current = false; });
    void directory.resolveDeletedAgentName(agentId).then(resolved => {
      if (current) name.value = resolved;
    });
  }, { immediate: true });

  return computed(() => {
    if (deletedAgentId.value === null) return null;
    return name.value === null
      ? scheduledTaskMessage('scheduledTasks.agent.deletedUnknown')
      : scheduledTaskMessage('scheduledTasks.agent.deletedWithName', { name: name.value });
  });
}

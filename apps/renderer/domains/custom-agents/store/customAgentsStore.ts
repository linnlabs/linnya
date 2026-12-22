import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { CustomAgent } from '@app/schemas/custom-agents';
import type { CustomAgentListItem, CustomAgentListResult } from '@app/schemas/custom-agent-requests';

export type CustomAgentsLoadState = 'idle' | 'loading' | 'ready' | 'error';

function toListItem(agent: CustomAgent): CustomAgentListItem {
  return {
    id: agent.id,
    version: agent.version,
    name: agent.definition.name,
    description: agent.definition.description,
    icon: agent.definition.icon,
    color: agent.definition.color,
    project_ids: [...agent.definition.projectIds],
    model: agent.definition.model,
    permission_cap: agent.definition.permissionCap,
    updated_at: agent.updatedAt,
    invocable: agent.definition.invocable,
    can_delegate: agent.definition.canDelegate,
  };
}

/**
 * 自定义 Agent 列表的 Renderer 快照。
 * 只持有同步状态与同步写入；读取、刷新与推送订阅全部在 orchestration/。
 */
export const useCustomAgentsStore = defineStore('custom-agents', () => {
  const agents = ref<readonly CustomAgentListItem[]>([]);
  const loadState = ref<CustomAgentsLoadState>('idle');
  /** 每次收到 custom-agents:changed 就加一，供正在打开的编辑页决定是否重读。 */
  const changeSeq = ref(0);

  function agentById(agentId: string): CustomAgentListItem | null {
    return agents.value.find(item => item.id === agentId) ?? null;
  }

  function applyList(result: CustomAgentListResult): void {
    agents.value = result.agents;
    loadState.value = 'ready';
  }

  function applyAgent(agent: CustomAgent): void {
    const next = toListItem(agent);
    const exists = agents.value.some(item => item.id === next.id);
    const updated = exists
      ? agents.value.map(item => (item.id === next.id ? next : item))
      : [next, ...agents.value];
    // 保持与服务端一致的排序：updated_at 倒序，同时间按 id 升序。
    agents.value = [...updated].sort((a, b) => (b.updated_at - a.updated_at) || a.id.localeCompare(b.id));
    if (loadState.value !== 'ready') loadState.value = 'ready';
  }

  function removeAgent(agentId: string): void {
    agents.value = agents.value.filter(item => item.id !== agentId);
  }

  function markLoading(): void {
    if (loadState.value !== 'ready') loadState.value = 'loading';
  }

  function markError(): void {
    if (loadState.value !== 'ready') loadState.value = 'error';
  }

  function noteChanged(): void {
    changeSeq.value += 1;
  }

  return {
    agents,
    loadState,
    changeSeq,
    agentById,
    applyList,
    applyAgent,
    removeAgent,
    markLoading,
    markError,
    noteChanged,
  };
});

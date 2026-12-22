import { computed } from 'vue';
import { useCustomAgentsStore } from '@/domains/custom-agents';
import type {
  UserAgentDirectoryPort,
  UserAgentEntry,
} from '@/domains/conversation/features/user-agents';

/** 把 custom-agents 列表投影为对话使用只读名录；编号补上运行时身份前缀。 */
export function createUserAgentDirectoryPort(): UserAgentDirectoryPort {
  const store = useCustomAgentsStore();
  const agents = computed<readonly UserAgentEntry[]>(() => store.agents.map(agent => ({
    agentId: `custom:${agent.id}`,
    name: agent.name,
    description: agent.description,
    icon: agent.icon,
    color: agent.color,
    projectIds: [...agent.project_ids],
  })));
  return { agents };
}

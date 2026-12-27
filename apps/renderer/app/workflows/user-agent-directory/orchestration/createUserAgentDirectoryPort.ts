import { computed } from 'vue';
import { customAgentsClient, useCustomAgentsStore } from '@/domains/custom-agents';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store';
import {
  parseCustomAgentRuntimeId,
  type UserAgentDirectoryPort,
  type UserAgentEntry,
  type UserAgentProjectSummary,
} from '@/domains/conversation/features/user-agents';

/** 把 custom-agents 列表与项目顺序投影为对话使用的只读名录；编号补上运行时身份前缀。 */
export function createUserAgentDirectoryPort(): UserAgentDirectoryPort {
  const store = useCustomAgentsStore();
  const projectsStore = useWorkspaceProjectsStore();
  let cachedChangeSeq = -1;
  const deletedNameCache = new Map<string, Promise<string | null>>();

  const agents = computed<readonly UserAgentEntry[]>(() => store.agents.map(agent => ({
    agentId: `custom:${agent.id}`,
    name: agent.name,
    description: agent.description,
    icon: agent.icon,
    color: agent.color,
    projectIds: [...agent.project_ids],
    model: agent.model,
    permissionCap: agent.permission_cap,
  })));

  const ready = computed(() => store.loadState === 'ready');

  const projects = computed<readonly UserAgentProjectSummary[]>(() =>
    projectsStore.projects.map(project => ({ id: project.id, name: project.name })));

  function resolveDeletedAgentName(agentId: string): Promise<string | null> {
    const rawId = parseCustomAgentRuntimeId(agentId);
    if (!rawId) return Promise.resolve(null);
    if (cachedChangeSeq !== store.changeSeq) {
      cachedChangeSeq = store.changeSeq;
      deletedNameCache.clear();
    }
    const existing = deletedNameCache.get(rawId);
    if (existing) return existing;

    const pending = customAgentsClient.get({ id: rawId })
      .then((result): string | null => {
        if (result.status === 'deleted' || result.status === 'ok') return result.agent.definition.name;
        if (result.status === 'purged') return result.agent.name;
        return null;
      })
      .catch((error: unknown) => {
        console.warn('[user-agent-directory] 查询已删除 Agent 名称失败', error);
        deletedNameCache.delete(rawId);
        return null;
      });
    deletedNameCache.set(rawId, pending);
    return pending;
  }

  return { agents, ready, projects, resolveDeletedAgentName };
}

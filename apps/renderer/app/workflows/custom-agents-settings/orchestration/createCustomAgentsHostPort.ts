import { useNavigationScope } from '@/app/navigation';
import { openDraftConversationWithAgent } from '@/app/workflows/conversation-draft/orchestration/openDraftConversationWithAgent';
import { countScheduledTasksUsingAgent } from '@/app/workflows/user-agent-directory/functions/countScheduledTasksUsingAgent';
import type { CustomAgentsHostPort } from '@/domains/custom-agents';
import { useScheduledTasksStore } from '@/domains/scheduled-tasks';

/** 给“我的 Agent”设置页提供定时任务计数和试聊。 */
export function createCustomAgentsHostPort(): CustomAgentsHostPort {
  return {
    countScheduledTasks: agentId => countScheduledTasksUsingAgent(useScheduledTasksStore().tasks, agentId),
    // 设置盖在当前画面上，试聊就在用户此刻所在的项目里开新对话，不换地方。
    openTryChat: agentId => openDraftConversationWithAgent(useNavigationScope().currentScope, agentId),
  };
}

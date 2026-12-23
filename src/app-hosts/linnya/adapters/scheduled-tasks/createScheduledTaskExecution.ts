import { generateConversationId } from '@linnlabs/linnkit/contracts';
import { ConversationSelectedAgentIdSchema, PromptKeys, RESEARCH_AGENT_ID, ScheduledAgentIds } from '@app/schemas';
import type { ConversationControlFlowPort } from '../../application/conversation-control';
import type { ConversationCommandPermissions } from '../../application/conversation-command-permissions';
import { readConversationActivities, type ConversationActivityPorts } from '../../application/conversation-activity';
import { PROCESS_RESTART_PAUSE_REASON } from '../../application/run-resumption';
import type { ScheduledExecutionFact, ScheduledTaskExecutionPort } from '../../application/scheduled-tasks';
import type { HistoryService } from 'src/features/conversation/history/history.service';

function scheduledConversationAgentId(agent: string): string {
  if (agent === 'default') return PromptKeys.DEFAULT;
  if (agent === 'research') return RESEARCH_AGENT_ID;
  return agent;
}

function scheduledRequestAgentId(agent: string): string {
  if (agent === 'default') return ScheduledAgentIds.default;
  if (agent === 'research') return ScheduledAgentIds.research;
  return agent;
}

export function createScheduledTaskExecution(input: {
  flow: Pick<ConversationControlFlowPort, 'start' | 'stop'>;
  history: Pick<HistoryService, 'updateConversationSelectedAgent'>;
  permissions: Pick<ConversationCommandPermissions, 'initializeForNewConversation'>;
  activity: ConversationActivityPorts;
}): ScheduledTaskExecutionPort {
  return {
    async start(task, run, modelId, prepared) {
      if (run.started_at === null) throw new Error('Scheduled run has no start time');
      const conversationId = generateConversationId();
      const agent = scheduledConversationAgentId(task.agent);
      // 初始化档位同时让新对话落库。已存在的对话会被权限 owner 拒绝。
      await input.permissions.initializeForNewConversation({ conversation_id: conversationId, project_id: task.project_id }, task.permission_level);
      const updated = await input.history.updateConversationSelectedAgent(conversationId, ConversationSelectedAgentIdSchema.parse(agent), task.project_id);
      if (!updated) throw new Error(`Unable to save Agent for scheduled conversation ${conversationId}`);
      prepared(conversationId);
      const receipt = await input.flow.start({
        conversation_id: conversationId,
        project_id: task.project_id,
        new_events: [{ type: 'user_input', content: task.prompt, timestamp: run.started_at, source: 'system' }],
        options: {
          model_id: modelId,
          selected_agent_id: ConversationSelectedAgentIdSchema.parse(scheduledRequestAgentId(task.agent)),
          project_metadata: { id: task.project_id },
          run_lane: 'foreground',
          event_visibility: 'conversation',
          scheduled_run: { task_id: task.id, task_run_id: run.id, planned_at: run.planned_at },
        },
      });
      return receipt.runId;
    },
    async read(runs) {
      if (runs.length === 0) return new Map();
      const exactRuns = new Map<string, string>();
      for (const run of runs) {
        if (run.conversation_id && run.run_id) exactRuns.set(run.conversation_id, run.run_id);
      }
      const activities = await readConversationActivities(input.activity, [...exactRuns.keys()], exactRuns);
      return new Map<string, ScheduledExecutionFact>(runs.map(run => {
        const activity = run.conversation_id ? activities[run.conversation_id] : undefined;
        if (!activity?.run_id || (run.run_id && run.run_id !== activity.run_id)) return [run.id, { state: 'missing', runId: null }];
        if (activity.run_status === 'completed' || activity.run_status === 'failed') return [run.id, { state: activity.run_status, runId: activity.run_id }];
        // Flow 把出错停下的运行保留为可继续的暂停；定时历史按这次尝试的结果记录。
        // 只有用户暂停和进程消失后的恢复不是运行自己出错，其余原因（含无法分类的异常）都算失败。
        const pause = activity.pause;
        if (pause?.settled && pause.reason !== 'user_pause' && pause.reason !== PROCESS_RESTART_PAUSE_REASON) {
          return [run.id, { state: 'failed', runId: activity.run_id }];
        }
        const state = activity.state === 'awaiting_approval' || activity.state === 'awaiting_answer' || activity.state === 'interrupted'
          ? activity.state : 'running';
        return [run.id, { state, runId: activity.run_id }];
      }));
    },
    async stop(conversationId, runId, reason) { await input.flow.stop(runId, conversationId, reason); },
  };
}

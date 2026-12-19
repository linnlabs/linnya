import type { ConversationActivity } from '@app/schemas';
import { toReadModelAgentId } from '@app/schemas/conversation/selected-agent';
import type { WorkbenchNeed, WorkbenchNotice, WorkbenchRun, WorkbenchSource } from '@app/schemas/workbench';
import {
  projectConversationActivity,
  readConversationActivities,
} from '../../conversation-activity';
import {
  readPendingInteraction,
  selectCommandApprovalRunScope,
  type ConversationControlRunRecord,
} from '../../conversation-control';
import type { WorkbenchExecutingCall, WorkbenchPorts, WorkbenchRunFacts } from '../definitions/workbenchPorts';
import { projectApprovalNeed, projectQuestionNeed } from '../functions/projectNeeds';
import { projectRunNotice } from '../functions/projectNotices';
import { projectRunStep, readCallDescription } from '../functions/projectRunStep';

export interface WorkbenchItem {
  readonly projectId: string;
  readonly item:
    | { readonly kind: 'run'; readonly run: WorkbenchRun }
    | { readonly kind: 'need'; readonly need: WorkbenchNeed }
    | { readonly kind: 'notice'; readonly notice: WorkbenchNotice };
}

interface ActiveConversation {
  readonly projectId: string;
  readonly activity: ConversationActivity;
  readonly root: ConversationControlRunRecord;
  readonly scope: readonly ConversationControlRunRecord[];
}

/** 子运行也算在跑，只要它自己还没结束；等用户的子运行同样留着，界面要说清是谁停下了。 */
function isActive(run: ConversationControlRunRecord): boolean {
  return run.status !== 'completed' && run.status !== 'failed' && run.status !== 'cancelled'
    && !(run.status === 'paused' && run.pausedAt !== undefined);
}

/**
 * 读出所有不空闲的对话：在跑的、等用户的和停在半路的。
 *
 * 状态只认 conversation activity 的口径，与侧栏一致；审批、提问各读自己的 owner。
 * 单个对话的提问或派活读不出来只记下来源，不影响别的对话。
 */
export async function readRunActivities(
  ports: WorkbenchPorts, fail: (source: WorkbenchSource, error: unknown) => void,
): Promise<WorkbenchItem[]> {
  const candidates = await ports.activity.runs.listActivityCandidates();
  const projectOf = new Map(candidates.flatMap(({ conversationId, projectId }) => projectId === null ? [] : [[conversationId, projectId] as const]));
  const conversationIds = [...projectOf.keys()];
  if (conversationIds.length === 0) return [];

  const records = await ports.activity.runs.readCandidates(conversationIds);
  const activities = await readConversationActivities(
    { ...ports.activity, runs: { readCandidates: async () => records } }, conversationIds,
  );
  const conversations: ActiveConversation[] = [];
  for (const [conversationId, projectId] of projectOf) {
    const activity = activities[conversationId];
    const runs = records.get(conversationId) ?? [];
    const root = runs.find(run => run.runId === activity?.run_id);
    if (!activity || !root || activity.state === 'idle') continue;
    const scope = selectCommandApprovalRunScope(conversationId, root.runId, runs);
    conversations.push({ projectId, activity, root, scope: runs.filter(run => scope.has(run.runId)) });
  }

  const activeRunIds = conversations.flatMap(({ scope }) => scope.filter(isActive).map(run => run.runId));
  const facts = ports.runs.readRunFacts([...activeRunIds, ...conversations.map(({ root }) => root.runId)]);
  const calls = ports.runs.readExecutingCalls(activeRunIds);
  const titles = ports.runs.readConversationTitles(conversations.map(({ root }) => root.conversationId));

  const items: WorkbenchItem[] = [];
  for (const conversation of conversations) {
    const { projectId, activity, root } = conversation;
    const title = titles.get(root.conversationId)?.trim() || null;
    if (activity.state === 'interrupted') {
      const notice = projectRunNotice({
        activity, conversationId: root.conversationId, title, errorCode: facts.get(root.runId)?.errorCode ?? null,
      });
      if (notice) items.push({ projectId, item: { kind: 'notice', notice } });
      continue;
    }
    for (const run of readRuns(ports, conversation, { title, facts, calls, titles, fail })) {
      items.push({ projectId, item: { kind: 'run', run } });
    }
    for (const need of readApprovals(ports, conversation, calls, fail)) {
      items.push({ projectId, item: { kind: 'need', need } });
    }
    // 子运行等批准时主运行可能同时在等回答：两件事都要列，不能用审批盖掉提问。
    if (root.status === 'awaiting_user') {
      try {
        const run = { ...root, metadata: { ...root.metadata, awaitingUser: facts.get(root.runId)?.awaitingUser } };
        const interaction = readPendingInteraction(run, await ports.readMessageTail(root.conversationId));
        items.push({ projectId, item: { kind: 'need', need: projectQuestionNeed(root, interaction, title) } });
      } catch (error: unknown) {
        fail('questions', error);
      }
    }
  }
  return items;
}

interface RunContext {
  readonly title: string | null;
  readonly facts: ReadonlyMap<string, WorkbenchRunFacts>;
  readonly calls: ReadonlyMap<string, readonly WorkbenchExecutingCall[]>;
  readonly titles: ReadonlyMap<string, string>;
  readonly fail: (source: WorkbenchSource, error: unknown) => void;
}

function readRuns(ports: WorkbenchPorts, conversation: ActiveConversation, context: RunContext): WorkbenchRun[] {
  const { root, activity, scope } = conversation;
  const origin = readOrigin(ports, root, context);
  return scope.filter(run => run.runId === root.runId || isActive(run)).map(run => {
    const own = run.runId === root.runId ? activity : projectConversationActivity(run, countApprovals(ports, run));
    return {
      run_id: run.runId,
      conversation_id: run.conversationId,
      conversation_title: context.title,
      agent_id: toReadModelAgentId(context.facts.get(run.runId)?.agentId ?? null),
      parent_run_id: run.parentRunId ?? null,
      ...origin,
      activity: own,
      started_at: run.startedAt,
      // 等批准、等回答时工具调用仍登记为执行中，但此刻并没有在做事，由状态说明。
      step: own.state === 'running' ? projectRunStep(context.calls.get(run.runId) ?? []) : null,
    };
  });
}

/** 派单启动的运行标为 delegated；用户后来在被派对话里自己发起的仍是 user，但保留是谁派的。 */
function readOrigin(
  ports: WorkbenchPorts, root: ConversationControlRunRecord, context: RunContext,
): Pick<WorkbenchRun, 'trigger' | 'delegated_by'> {
  const facts = context.facts.get(root.runId);
  const trigger = facts?.scheduled ? 'scheduled' : facts?.external ? 'external' : 'user';
  try {
    const delegation = ports.delegations?.findByConversation(root.conversationId) ?? null;
    if (!delegation) return { trigger, delegated_by: null };
    const lead = delegation.lead_conversation_id;
    return {
      trigger: delegation.dispatches.some(dispatch => dispatch.run_id === root.runId) ? 'delegated' : trigger,
      delegated_by: lead === null ? null : {
        conversation_id: lead,
        conversation_title: ports.runs.readConversationTitles([lead]).get(lead)?.trim() || null,
      },
    };
  } catch (error: unknown) {
    context.fail('runs', error);
    return { trigger, delegated_by: null };
  }
}

function countApprovals(ports: WorkbenchPorts, run: ConversationControlRunRecord): number | null {
  const pending = ports.activity.approvals.readControlPending(run.conversationId);
  return pending === undefined ? null
    : pending.filter(approval => approval.status === 'awaiting_reply' && approval.agent_run_id === run.runId).length;
}

function readApprovals(
  ports: WorkbenchPorts, { root, scope }: ActiveConversation,
  calls: ReadonlyMap<string, readonly WorkbenchExecutingCall[]>, fail: RunContext['fail'],
): WorkbenchNeed[] {
  const pending = ports.activity.approvals.readControlPending(root.conversationId);
  if (pending === undefined) {
    fail('approvals', new Error('Command approvals are not available'));
    return [];
  }
  const runIds = new Set(scope.map(run => run.runId));
  return pending.filter(approval => approval.status === 'awaiting_reply' && runIds.has(approval.agent_run_id)).map(approval => {
    const call = calls.get(approval.agent_run_id)?.find(item => item.toolCallId === approval.origin_tool_call_id);
    return projectApprovalNeed(approval, call ? readCallDescription(call) : null);
  });
}

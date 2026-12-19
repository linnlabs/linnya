import type { ConversationActivity, ConversationActivityList, ConversationExternalSender } from '@app/schemas';
import {
  ConversationAttentionNotificationSchema,
  type ConversationAttentionKind,
  type ConversationAttentionNotification,
  type ConversationAttentionSource,
} from '@app/schemas/conversation-attention';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import type { ConversationDelegationReader } from '../../conversation-delegation/definitions/conversationDelegation';
import type { ConversationAttentionMeta } from '../definitions/conversationAttention';

export interface AttentionKeyEntry {
  readonly key: string;
  /**
   * 具有唯一实体身份的键（审批请求号、交互号、决策卡号）在当前进程内永久去重，
   * 避免状态抖动或后续新运行启停时重复提醒同一件事；无细分编号的回退段键只在持续等待期间去重。
   */
  readonly durable: boolean;
}

export interface AttentionDecisionEntry extends AttentionKeyEntry {
  readonly durable: true;
  readonly card: DecisionCard;
}

export interface ConversationWaitingSnapshot {
  readonly conversationId: string;
  readonly projectId: string | null;
  readonly primaryRunId: string;
  readonly approvals: readonly AttentionKeyEntry[];
  readonly answers: readonly AttentionKeyEntry[];
  readonly decisions: readonly AttentionDecisionEntry[];
}

export interface AttentionHandledState {
  readonly durableKeys: ReadonlySet<string>;
  readonly activeEpisodeKeys: ReadonlySet<string>;
}

export interface ConversationAttentionTrigger {
  readonly conversationId: string;
  readonly projectId: string | null;
  readonly primaryRunId: string;
  readonly newApprovalCount: number;
  readonly newAnswerCount: number;
  readonly newDecisions: readonly DecisionCard[];
}

export function createEmptyAttentionHandledState(): AttentionHandledState {
  return {
    durableKeys: new Set<string>(),
    activeEpisodeKeys: new Set<string>(),
  };
}

/**
 * 决策卡只在对话已停下时触发通知：提卡后还在干（running / unavailable）不打扰。
 * 停下包含正常空闲（不在非空闲列表里）、已中断、等批准和等回答；后两者会和同一次停下的卡合并成一条。
 */
export function isConversationStopped(activity: ConversationActivity | undefined): boolean {
  if (!activity) return true;
  return activity.state !== 'running' && activity.state !== 'unavailable';
}

export function collectConversationWaitingSnapshots(input: {
  readonly activities: ConversationActivityList;
  readonly pendingUserDecisions: readonly DecisionCard[];
  readonly readPendingApprovalIds: (conversationId: string, runId: string) => readonly string[];
  readonly readPendingInteractionId: (runId: string) => string | null;
}): readonly ConversationWaitingSnapshot[] {
  const activityByConversation = new Map<string, { projectId: string | null; activity: ConversationActivity }>();
  for (const item of input.activities.conversations) {
    activityByConversation.set(item.conversation_id, {
      projectId: item.project_id,
      activity: item.activity,
    });
  }

  const mutable = new Map<string, {
    conversationId: string;
    projectId: string | null;
    primaryRunId: string | null;
    approvals: AttentionKeyEntry[];
    answers: AttentionKeyEntry[];
    decisions: AttentionDecisionEntry[];
  }>();

  const ensureEntry = (conversationId: string, projectId: string | null) => {
    let entry = mutable.get(conversationId);
    if (!entry) {
      entry = {
        conversationId,
        projectId,
        primaryRunId: null,
        approvals: [],
        answers: [],
        decisions: [],
      };
      mutable.set(conversationId, entry);
    }
    return entry;
  };

  for (const { conversation_id, project_id, activity } of input.activities.conversations) {
    if (activity.run_id === null) continue;
    const isSettled = activity.state === 'idle' || activity.state === 'interrupted';
    if (isSettled || activity.state === 'unavailable') continue;

    if (activity.state === 'awaiting_approval') {
      const entry = ensureEntry(conversation_id, project_id);
      entry.primaryRunId = activity.run_id;
      const approvalIds = [...new Set(input.readPendingApprovalIds(conversation_id, activity.run_id))].sort();
      if (approvalIds.length > 0) {
        for (const approvalId of approvalIds) {
          entry.approvals.push({ key: `approval:${approvalId}`, durable: true });
        }
      } else {
        entry.approvals.push({ key: `approval-episode:${activity.run_id}`, durable: false });
      }
    }

    // 同一段对话同时存在命令审批和待回答交互时，activity.state 优先显示 awaiting_approval，
    // 这里直接核对 run_status 才能把同一次停下的提问一并合并，不漏也不在审批结束后误发第二条。
    if (activity.run_status === 'awaiting_user') {
      const entry = ensureEntry(conversation_id, project_id);
      entry.primaryRunId ??= activity.run_id;
      const interactionId = input.readPendingInteractionId(activity.run_id);
      if (interactionId) {
        entry.answers.push({ key: `interaction:${activity.run_id}:${interactionId}`, durable: true });
      } else {
        entry.answers.push({ key: `answer-episode:${activity.run_id}`, durable: false });
      }
    }
  }

  const eligibleDecisions = input.pendingUserDecisions
    .filter(card => card.status === 'open' && card.responsible === 'user')
    .sort((left, right) => left.created_at - right.created_at || left.id.localeCompare(right.id));

  for (const card of eligibleDecisions) {
    const existingActivity = activityByConversation.get(card.conversation_id);
    if (!isConversationStopped(existingActivity?.activity)) continue;
    const entry = ensureEntry(card.conversation_id, existingActivity?.projectId ?? card.project_id);
    entry.primaryRunId ??= card.run_id;
    entry.decisions.push({ key: `decision:${card.id}`, durable: true, card });
  }

  const snapshots: ConversationWaitingSnapshot[] = [];
  for (const entry of mutable.values()) {
    if (!entry.primaryRunId) continue;
    if (entry.approvals.length === 0 && entry.answers.length === 0 && entry.decisions.length === 0) continue;
    snapshots.push({
      conversationId: entry.conversationId,
      projectId: entry.projectId,
      primaryRunId: entry.primaryRunId,
      approvals: entry.approvals,
      answers: entry.answers,
      decisions: entry.decisions,
    });
  }
  return snapshots;
}

export function selectNewAttentionTriggers(
  snapshots: readonly ConversationWaitingSnapshot[],
  previous: AttentionHandledState,
): {
  readonly triggers: readonly ConversationAttentionTrigger[];
  readonly nextState: AttentionHandledState;
} {
  const nextDurableKeys = new Set(previous.durableKeys);
  const nextActiveEpisodeKeys = new Set<string>();
  const triggers: ConversationAttentionTrigger[] = [];

  const isHandled = (entry: AttentionKeyEntry): boolean => (
    entry.durable
      ? previous.durableKeys.has(entry.key)
      : previous.activeEpisodeKeys.has(entry.key)
  );
  const record = (entry: AttentionKeyEntry): void => {
    if (entry.durable) nextDurableKeys.add(entry.key);
    else nextActiveEpisodeKeys.add(entry.key);
  };

  for (const snapshot of snapshots) {
    let newApprovalCount = 0;
    for (const approval of snapshot.approvals) {
      if (!isHandled(approval)) newApprovalCount++;
      record(approval);
    }

    let newAnswerCount = 0;
    for (const answer of snapshot.answers) {
      if (!isHandled(answer)) newAnswerCount++;
      record(answer);
    }

    const newDecisions: DecisionCard[] = [];
    for (const decision of snapshot.decisions) {
      if (!isHandled(decision)) newDecisions.push(decision.card);
      record(decision);
    }

    if (newApprovalCount === 0 && newAnswerCount === 0 && newDecisions.length === 0) continue;

    // 仅由决策卡触发时，用新触发主卡的 run_id 判断来源，避免被同一对话后续无关运行的来源覆盖。
    const primaryRunId = newApprovalCount > 0 || newAnswerCount > 0
      ? snapshot.primaryRunId
      : (newDecisions[0]?.run_id ?? snapshot.primaryRunId);

    triggers.push({
      conversationId: snapshot.conversationId,
      projectId: snapshot.projectId,
      primaryRunId,
      newApprovalCount,
      newAnswerCount,
      newDecisions,
    });
  }

  return {
    triggers,
    nextState: {
      durableKeys: nextDurableKeys,
      activeEpisodeKeys: nextActiveEpisodeKeys,
    },
  };
}

/**
 * 去掉用户此刻已经看得见的等待。主控转交的卡同时显示在主控对话里，
 * 所以看着原对话或看着主控对话，都算已经看见这张卡。
 */
export function withoutVisibleWaits(
  trigger: ConversationAttentionTrigger,
  isVisible: (conversationId: string) => boolean,
): ConversationAttentionTrigger | null {
  if (isVisible(trigger.conversationId)) return null;
  const newDecisions = trigger.newDecisions.filter(card => !card.forward || !isVisible(card.forward.conversation_id));
  return newDecisions.length + trigger.newApprovalCount + trigger.newAnswerCount > 0 ? { ...trigger, newDecisions } : null;
}

/**
 * 如实区分四种来源：外部入口、定时、被派、本人。
 * 只有外部入口带自报发件人；派活按具体派单 run_id 核对，用户自己在被派或定时对话里后续发起的运行归为本人。
 */
export function resolveConversationAttentionSource(input: {
  readonly conversationId: string;
  readonly runId: string;
  readonly readExternalSender: (runId: string) => ConversationExternalSender | null;
  readonly isScheduledRun: (runId: string) => boolean;
  readonly delegations: Pick<ConversationDelegationReader, 'findByConversation'>;
}): ConversationAttentionSource {
  const sender = input.readExternalSender(input.runId);
  if (sender) return { kind: 'external', sender };
  if (input.isScheduledRun(input.runId)) return { kind: 'scheduled' };
  const delegation = input.delegations.findByConversation(input.conversationId);
  if (delegation?.dispatches.some(dispatch => dispatch.run_id === input.runId)) {
    return { kind: 'delegated' };
  }
  return { kind: 'user' };
}

export function buildConversationAttentionNotification(input: {
  readonly trigger: ConversationAttentionTrigger;
  readonly meta: ConversationAttentionMeta;
  readonly source: ConversationAttentionSource;
}): ConversationAttentionNotification {
  const { trigger, meta, source } = input;
  const kind: ConversationAttentionKind = trigger.newApprovalCount > 0
    ? 'awaiting_approval'
    : trigger.newAnswerCount > 0
      ? 'awaiting_answer'
      : 'pending_decision';
  const primaryDecision = trigger.newDecisions[0] ?? null;

  return ConversationAttentionNotificationSchema.parse({
    kind,
    counts: {
      approval: trigger.newApprovalCount,
      answer: trigger.newAnswerCount,
      decision: trigger.newDecisions.length,
    },
    conversation_id: meta.conversationId,
    project_id: meta.projectId,
    project_name: meta.projectName,
    conversation_title: meta.conversationTitle,
    decision_card_id: primaryDecision?.id ?? null,
    decision_title: primaryDecision?.proposal.title ?? null,
    source,
  });
}

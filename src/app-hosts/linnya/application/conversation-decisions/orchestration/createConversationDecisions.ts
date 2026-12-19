import { randomBytes } from 'node:crypto';
import {
  DecisionAnswerRequestSchema,
  DecisionCardSchema,
  DecisionProposalSchema,
  DecisionRecommendationSchema,
  type DecisionAnswerRequest,
  type DecisionAnswerResponse,
  type DecisionCard,
} from '@app/schemas/conversation-decisions';
import type { ConversationDelegation } from '@app/schemas/conversation-delegations';
import type {
  ConversationDecisionCollaborators,
  ConversationDecisions,
  ConversationDecisionStore,
  DecisionCaller,
  DecisionListing,
  DecisionMaterialReader,
  DecisionRejectionCode,
  DecisionResult,
  StoredDecision,
} from '../definitions/conversationDecisions';
import type { PermissionCeiling } from '../../conversation-delivery/definitions/flowDeliveryStart';
import { buildDecisionAnswerDelivery } from '../functions/decisionAnswerDelivery';
import {
  decisionDeliveryId, findDecisionImage, hasStaleMaterials, projectDecisionCard, resolveDecisionResponsible,
} from '../functions/decisionRules';

const CLOSED_MESSAGE: Record<Exclude<DecisionCard['status'], 'open'>, string> = {
  answered: '这张决策卡已有答复。',
  withdrawn: '这张决策卡已撤回。',
  replaced: '这张决策卡已被新卡替换。',
};

function reject(code: DecisionRejectionCode, message: string) {
  return { ok: false, code, message } as const;
}

export function createConversationDecisions(input: ConversationDecisionCollaborators & {
  readonly store: ConversationDecisionStore;
  readonly materials: DecisionMaterialReader;
  /** 卡片事实变化后调用；只是失效信号，读取方自己重读。 */
  readonly onChanged: () => void;
  readonly now?: () => number;
}): ConversationDecisions {
  const { store, materials, delegations, deliveries } = input;
  const now = input.now ?? Date.now;

  function responsibleFor(decision: StoredDecision) {
    return resolveDecisionResponsible(
      decision,
      delegations.findByConversation(decision.conversationId),
      delegation => delegations.isLeadReachable(delegation),
    );
  }

  async function project(decisions: readonly StoredDecision[]): Promise<DecisionCard[]> {
    const states = deliveries.read(decisions.filter(item => item.answer).map(item => decisionDeliveryId(item.id)));
    return Promise.all(decisions.map(async decision => DecisionCardSchema.parse(projectDecisionCard({
      decision,
      responsible: responsibleFor(decision),
      materialStates: await materials.inspect(decision, decision.proposal.materials),
      delivery: states.get(decisionDeliveryId(decision.id)),
    }))));
  }

  async function card(id: string): Promise<DecisionCard> {
    const decision = store.get(id);
    if (!decision) throw new Error(`Decision ${id} disappeared while it was being updated`);
    return (await project([decision]))[0];
  }

  /** 别的对话的卡一律回答“不存在”，不透露它的编号有效。 */
  function leadDelegation(caller: DecisionCaller, id: string): DecisionResult<{ decision: StoredDecision; delegation: ConversationDelegation }> {
    const decision = store.get(id);
    const delegation = decision && delegations.findByConversation(decision.conversationId);
    if (!decision || !delegation || delegation.lead_conversation_id !== caller.conversationId) {
      return decision?.conversationId === caller.conversationId
        ? reject('not_lead', '本对话提出的决策卡不能由自己答复或转交。')
        : reject('not_found', '没有这张决策卡，或它不属于本对话直接派出的对话。');
    }
    if (decision.status !== 'open') return reject('not_open', CLOSED_MESSAGE[decision.status]);
    if (decision.forward) return reject('already_forwarded', '这张决策卡已转交用户，由用户决定。');
    return { ok: true, value: { decision, delegation } };
  }

  function ownOpenDecision(caller: DecisionCaller, id: string): DecisionResult<StoredDecision> {
    const decision = store.get(id);
    if (!decision || decision.conversationId !== caller.conversationId) return reject('not_found', '本对话没有这张决策卡。');
    if (decision.status !== 'open') return reject('not_open', CLOSED_MESSAGE[decision.status]);
    return { ok: true, value: decision };
  }

  /**
   * 选定与“等待送达”在同一事务成立：只有前者，原对话永远不知道结果；只有后者，会送去一个没人做过的决定。
   * 材料先在事务外核对，文件摘要是异步读取，不能占着写锁等磁盘。
   */
  async function settle(
    decision: StoredDecision,
    request: DecisionAnswerRequest,
    author: { readonly by: 'user' } | { readonly by: 'lead'; readonly ceiling: PermissionCeiling },
    stillAllowed: () => boolean,
  ): Promise<DecisionResult<DecisionAnswerResponse['outcome']>> {
    if (!decision.proposal.options.some(option => option.id === request.option_id)) {
      return reject('invalid_option', `没有选项 ${request.option_id}。可选：${decision.proposal.options.map(option => option.id).join('、')}。`);
    }
    const stale = hasStaleMaterials(await materials.inspect(decision, decision.proposal.materials));
    if (stale && !request.accept_changed_materials) return { ok: true, value: 'materials_changed' };
    const accepted = store.writeTransaction(() => {
      if (!stillAllowed()) return false;
      const answer = { option_id: request.option_id, note: request.note, answered_by: author.by, answered_at: now() };
      if (!store.answer(decision.id, answer)) return false;
      deliveries.enqueueInTransaction({
        ...buildDecisionAnswerDelivery(decision, answer, stale),
        ...(author.by === 'lead' ? { ceiling: author.ceiling } : {}),
      });
      return true;
    });
    if (!accepted) return { ok: true, value: store.get(decision.id)?.status === 'answered' ? 'already_answered' : 'not_open' };
    input.onChanged();
    deliveries.poke(decision.conversationId);
    return { ok: true, value: 'accepted' };
  }

  async function listVisible(conversationId: string): Promise<readonly DecisionListing[]> {
    const dispatched = delegations.listByLead(conversationId);
    const titles = new Map(dispatched.map(item => [item.conversation_id, item.title]));
    const cards = await project(store.listByOrigin([conversationId, ...titles.keys()]));
    return cards.map(item => ({ card: item, delegationTitle: titles.get(item.conversation_id) ?? null }));
  }

  return {
    async create(caller, proposal, replaces) {
      const parsed = DecisionProposalSchema.safeParse(proposal);
      if (!parsed.success) {
        return reject('invalid_proposal', parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('\n'));
      }
      const id = `dec_${randomBytes(6).toString('hex')}`;
      const failure = store.writeTransaction(() => {
        if (replaces !== null) {
          const previous = ownOpenDecision(caller, replaces);
          if (!previous.ok) return previous;
        }
        store.insert({ id, conversationId: caller.conversationId, runId: caller.runId, createdAt: now(), proposal: parsed.data });
        if (replaces !== null) store.close(replaces, { runId: caller.runId, replacedBy: id });
        return null;
      });
      if (failure) return failure;
      input.onChanged();
      return { ok: true, value: await card(id) };
    },

    async withdraw(caller, id) {
      const own = ownOpenDecision(caller, id);
      if (!own.ok) return own;
      if (!store.close(id, { runId: caller.runId, replacedBy: null })) return reject('not_open', '这张决策卡刚刚已有答复。');
      input.onChanged();
      return { ok: true, value: await card(id) };
    },

    async forward(caller, id, recommendation) {
      const target = leadDelegation(caller, id);
      if (!target.ok) return target;
      const advice = DecisionRecommendationSchema.safeParse(recommendation);
      if (!advice.success) return reject('invalid_proposal', `recommendation: ${advice.error.issues[0].message}`);
      const forwarded = store.forward(id, {
        conversation_id: caller.conversationId, run_id: caller.runId, recommendation: advice.data, forwarded_at: now(),
      });
      if (!forwarded) return reject('not_open', '这张决策卡刚刚已有答复或已转交。');
      input.onChanged();
      return { ok: true, value: await card(id) };
    },

    async answerAsLead(caller, id, rawRequest) {
      const target = leadDelegation(caller, id);
      if (!target.ok) return target;
      const request = DecisionAnswerRequestSchema.parse(rawRequest);
      // 用户调低主控的权限后，主控不能借一句答复让被派对话按更高的旧档位去做。
      if (caller.commandPermission.status !== 'available') throw new Error('Cannot verify the permissions of the answering run.');
      const { permission_level, internal_data_access } = caller.commandPermission.snapshot;
      const author = { by: 'lead', ceiling: { permission_level, internal_data_access } } as const;
      // 核对材料期间用户可能已直接作答，或主控自己转交了出去，写入前在事务里再看一次。
      const outcome = await settle(target.value.decision, request, author, () => leadDelegation(caller, id).ok);
      if (!outcome.ok) return outcome;
      switch (outcome.value) {
        case 'accepted': return { ok: true, value: await card(id) };
        case 'materials_changed': return reject('materials_changed', '提卡后有材料发生变化或无法打开。请先用 show 核对；仍要按原方案决定时加 --accept-changed。');
        case 'already_answered': return reject('already_answered', CLOSED_MESSAGE.answered);
        case 'not_open': return reject('not_open', '这张决策卡刚刚已撤回、被替换或已转交用户。');
      }
    },

    async answerAsUser(id, rawRequest) {
      const request = DecisionAnswerRequestSchema.parse(rawRequest);
      const decision = store.get(id);
      if (!decision) return reject('not_found', '没有这张决策卡。');
      const outcome = decision.status === 'open'
        ? await settle(decision, request, { by: 'user' }, () => true)
        : { ok: true, value: decision.status === 'answered' ? 'already_answered' : 'not_open' } as const;
      if (!outcome.ok) return outcome;
      return { ok: true, value: { outcome: outcome.value, card: await card(id) } };
    },

    listVisible,

    async findVisible(conversationId, id) {
      const decision = store.get(id);
      if (!decision) return null;
      if (decision.conversationId === conversationId) return { card: await card(id), delegationTitle: null };
      const delegation = delegations.findByConversation(decision.conversationId);
      return delegation?.lead_conversation_id === conversationId
        ? { card: await card(id), delegationTitle: delegation.title } : null;
    },

    listForConversation: async conversationId => project(store.listForConversation(conversationId)),

    listAwaitingUser: async () => project(store.listOpen().filter(decision => responsibleFor(decision) === 'user')),

    async readImage(id, sha256) {
      const decision = store.get(id);
      const image = decision && findDecisionImage(decision.proposal.materials, sha256);
      // 转交后的卡仍从提出它的对话读图：路径只在那段对话的工作目录里成立。
      return image ? materials.readImage(decision.conversationId, image) : null;
    },
  };
}

import { randomBytes } from 'node:crypto';
import {
  DecisionAnswerRequestSchema,
  DecisionCardSchema,
  DecisionProposalSchema,
  DecisionRecommendationSchema,
  hasStaleDecisionMaterials,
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
  canManageDecision, decisionDeliveryId, findDecisionImages, isOwnDecision, projectDecisionCard, projectPendingDecision, resolveDecisionResponsible,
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
      materials: await materials.inspect(decision),
      delivery: states.get(decisionDeliveryId(decision.id)),
    }))));
  }

  async function card(id: string): Promise<DecisionCard> {
    const decision = store.get(id);
    if (!decision) throw new Error(`Decision ${id} disappeared while it was being updated`);
    return (await project([decision]))[0];
  }

  const hidden = () => reject('not_found', '没有这张决策卡，或它已有答复、已转交用户、不归本对话处理。');

  /** 同一次列表查询只查一次发起运行，进入写事务后重新取得资格。 */
  function leadAccess(caller: DecisionCaller) {
    const actor = { conversationId: caller.conversationId, isLeadRun: caller.isLeadRun() };
    return (decision: StoredDecision, delegation: ConversationDelegation | null) =>
      canManageDecision(actor, decision, delegation, item => delegations.isLeadReachable(item));
  }

  function leadDecision(caller: DecisionCaller, id: string): StoredDecision | null {
    const decision = store.get(id);
    return decision && leadAccess(caller)(decision, delegations.findByConversation(decision.conversationId)) ? decision : null;
  }

  function ownOpenDecision(caller: DecisionCaller, id: string): DecisionResult<StoredDecision> {
    const decision = store.get(id);
    if (!decision || !isOwnDecision(caller, decision)) {
      return reject('not_found', caller.externalSender ? '当前项目没有这张由外部 Agent 提出的决策卡。' : '本对话没有这张决策卡。');
    }
    if (decision.status !== 'open') return reject('not_open', CLOSED_MESSAGE[decision.status]);
    return { ok: true, value: decision };
  }

  /**
   * 选定与“等待送达”在同一事务成立：只有前者，原对话永远不知道结果；只有后者，会送去一个没人做过的决定。
   * 外部 Agent 提的卡只记答复，等它来读：送进那段对话会替用户启动一次 Linnya 模型运行。
   * 材料先在事务外核对，文件摘要是异步读取，不能占着写锁等磁盘。
   */
  async function settle(
    decision: StoredDecision,
    request: DecisionAnswerRequest,
    author: { readonly by: 'user' } | { readonly by: 'lead'; readonly ceiling: PermissionCeiling },
    stillAllowed: () => boolean,
  ): Promise<DecisionResult<DecisionAnswerResponse['outcome']>> {
    if (request.option_id !== null && !decision.proposal.options.some(option => option.id === request.option_id)) {
      return reject('invalid_option', `没有选项 ${request.option_id}。可选：${decision.proposal.options.map(option => option.id).join('、')}。`);
    }
    const inspection = await materials.inspect(decision);
    const stale = hasStaleDecisionMaterials(inspection.states);
    // 带版本确认的是刚重看的材料。即使文件恢复成提卡时的内容，中间版本的确认也已经失效。
    if (request.materials_revision === null ? stale : request.materials_revision !== inspection.revision)
      return { ok: true, value: 'materials_changed' };
    const accepted = store.writeTransaction(() => {
      if (!stillAllowed()) return false;
      const answer = { option_id: request.option_id, note: request.note, answered_by: author.by, answered_at: now() };
      if (!store.answer(decision.id, answer)) return false;
      if (!decision.externalSender) {
        deliveries.enqueueInTransaction({
          ...buildDecisionAnswerDelivery(decision, answer, stale),
          ...(author.by === 'lead' ? { ceiling: author.ceiling } : {}),
        });
      }
      return true;
    });
    if (!accepted) return { ok: true, value: store.get(decision.id)?.status === 'answered' ? 'already_answered' : 'not_open' };
    input.onChanged();
    if (!decision.externalSender) deliveries.poke(decision.conversationId);
    return { ok: true, value: 'accepted' };
  }

  function noteAnswerRead(decision: StoredDecision): void {
    if (decision.status === 'answered' && store.markAnswerRead(decision.id, now())) input.onChanged();
  }

  async function listVisible(caller: DecisionCaller): Promise<readonly DecisionListing[]> {
    if (caller.externalSender) {
      const cards = caller.projectId ? await project(store.listExternalByProject(caller.projectId)) : [];
      return cards.map(item => ({ card: item, delegationTitle: null }));
    }
    const dispatched = new Map(delegations.listByLead(caller.conversationId).map(item => [item.conversation_id, item]));
    const allowed = leadAccess(caller);
    const visible = store.listByOrigin([caller.conversationId, ...dispatched.keys()]).filter(decision =>
      decision.conversationId === caller.conversationId || allowed(decision, dispatched.get(decision.conversationId) ?? null));
    const cards = await project(visible);
    return cards.map(item => ({ card: item, delegationTitle: dispatched.get(item.conversation_id)?.title ?? null }));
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
        store.insert({ id, conversationId: caller.conversationId, runId: caller.runId, externalSender: caller.externalSender,
          createdAt: now(), proposal: parsed.data });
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
      if (!leadDecision(caller, id)) return hidden();
      const advice = DecisionRecommendationSchema.safeParse(recommendation);
      if (!advice.success) return reject('invalid_proposal', `recommendation: ${advice.error.issues[0].message}`);
      const forwarded = store.writeTransaction(() => leadDecision(caller, id) && store.forward(id, {
        conversation_id: caller.conversationId, run_id: caller.runId, recommendation: advice.data, forwarded_at: now(),
      }));
      if (!forwarded) return hidden();
      input.onChanged();
      return { ok: true, value: await card(id) };
    },

    async answerAsLead(caller, id, rawRequest) {
      const target = leadDecision(caller, id);
      if (!target) return hidden();
      const request = DecisionAnswerRequestSchema.parse(rawRequest);
      // 用户调低主控的权限后，主控不能借一句答复让被派对话按更高的旧档位去做。
      if (caller.commandPermission.status !== 'available') throw new Error('Cannot verify the permissions of the answering run.');
      const { permission_level, internal_data_access } = caller.commandPermission.snapshot;
      const author = { by: 'lead', ceiling: { permission_level, internal_data_access } } as const;
      // 核对材料期间用户可能已直接作答，或主控自己转交了出去，写入前在事务里再看一次。
      const outcome = await settle(target, request, author, () => leadDecision(caller, id) !== null);
      if (!outcome.ok) return outcome;
      switch (outcome.value) {
        case 'accepted': return { ok: true, value: await card(id) };
        case 'materials_changed': return reject('materials_changed', '材料已变化或无法打开。请核对最新的卡片，仍要选定时传入 --accept-changed MATERIALS_REVISION。');
        case 'already_answered':
        case 'not_open': return hidden();
      }
    },

    async answerAsUser(id, rawRequest, pendingInProject) {
      const request = DecisionAnswerRequestSchema.parse(rawRequest);
      const decision = store.get(id);
      if (!decision) return reject('not_found', '没有这张决策卡。');
      const outcome = decision.status === 'open'
        ? await settle(decision, request, { by: 'user' }, () => {
          // 主控的可用性会变。它重新接手的卡已退出用户待办，不能用旧清单代为作答。
          if (pendingInProject === undefined) return true;
          const current = store.get(id);
          return current?.projectId === pendingInProject && responsibleFor(current) === 'user';
        })
        : { ok: true, value: decision.status === 'answered' ? 'already_answered' : 'not_open' } as const;
      if (!outcome.ok) return outcome;
      return { ok: true, value: { outcome: outcome.value, card: await card(id) } };
    },

    listVisible,

    async findVisible(caller, id) {
      const decision = store.get(id);
      if (!decision) return null;
      if (isOwnDecision(caller, decision)) {
        if (caller.externalSender) noteAnswerRead(decision);
        return { card: await card(id), delegationTitle: null };
      }
      const delegation = delegations.findByConversation(decision.conversationId);
      return delegation && leadAccess(caller)(decision, delegation)
        ? { card: await card(id), delegationTitle: delegation.title } : null;
    },

    readExternal(id) {
      const decision = store.get(id);
      if (!decision?.externalSender) return null;
      noteAnswerRead(decision);
      return decision;
    },

    listForConversation: async conversationId => project(store.listForConversation(conversationId)),

    async readCard(id) {
      const decision = store.get(id);
      return decision ? (await project([decision]))[0] : null;
    },

    listAwaitingUser: async () => store.listOpen().filter(decision => responsibleFor(decision) === 'user').map(projectPendingDecision),

    async readImage(id, sha256) {
      const decision = store.get(id);
      if (!decision) return null;
      // 同一摘要可以来自多个路径。只在原对话、这张卡引用过的路径里找仍与原图一致的那一份。
      for (const image of findDecisionImages(decision.proposal.materials, sha256)) {
        const content = await materials.readImage(decision.conversationId, image);
        if (content) return content;
      }
      return null;
    },
  };
}

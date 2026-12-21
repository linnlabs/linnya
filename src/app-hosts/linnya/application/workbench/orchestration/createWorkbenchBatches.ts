import { randomUUID } from 'node:crypto';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import { WorkbenchBatchSchema, type WorkbenchBatch, type WorkbenchBatchItem, type WorkbenchBatchResult } from '@app/schemas/workbench-batch';
import type { ConversationDecisions } from '../../conversation-decisions';
import { NeedsRequestError, type BatchOutcome, type BatchSelection, type WorkbenchBatches } from '../definitions/workbenchBatch';
import type { WorkbenchPorts } from '../definitions/workbenchPorts';
import { buildBatchPlan, inactiveTaskPlugin, reportNeeds, selectBatchNeeds, selectedBatchItems } from '../functions/workbenchBatch';
import { reviewWorkbenchTask } from './projectWorkItems';
import { readWorkbenchNeeds } from './readWorkbenchSummary';

interface Pending {
  readonly batch: WorkbenchBatch;
  readonly decisions: ReadonlyMap<string, string>;
  readonly detach: () => void;
  readonly finish: (result: WorkbenchBatchResult | null) => void;
}

/** 每个 App Host 只装配一次。只有 HTTP 回复入口能取出清单并按用户身份执行。 */
export function createWorkbenchBatches(input: {
  readonly ports: WorkbenchPorts;
  readonly decisions: Pick<ConversationDecisions, 'readCard' | 'answerAsUser'>;
  readonly onChanged: () => void;
  readonly notify: (count: number) => Promise<void>;
}): WorkbenchBatches {
  const { ports } = input;
  let pending: Pending | null = null;
  let busy = false;

  async function prepare(projectId: string, signal: AbortSignal, selection?: BatchSelection) {
    const summary = await readWorkbenchNeeds(ports, selection?.allProjects ? undefined : projectId);
    signal.throwIfAborted();
    if (summary.unavailable.size) throw new NeedsRequestError('部分待处理事项无法读取，请稍后重试。');
    const selected = selectBatchNeeds(summary.projects, projectId, selection);
    const cards = new Map<string, DecisionCard>();
    // 总览只读摘要，生成清单才按范围逐张核对材料，避免同时打开所有项目的附件。
    for (const { need } of selected) {
      if (need.kind !== 'decision') continue;
      const card = await input.decisions.readCard(need.id);
      signal.throwIfAborted();
      if (card) cards.set(need.id, card);
    }
    return { ...buildBatchPlan(selected, cards, selection?.choices),
      inactiveTaskPlugin: inactiveTaskPlugin(summary.projects, projectId) };
  }

  async function apply(current: Pending, item: WorkbenchBatchItem): Promise<BatchOutcome> {
    if (item.kind === 'task') {
      const review = await reviewWorkbenchTask(ports.workItems(), {
        project_id: item.project_id, document_node_id: item.document_node_id, record_id: item.record_id,
        action: 'approve', revision: item.revision, request_id: `${current.batch.id}:${item.id}`,
      });
      return review.kind === 'done' ? 'done' : 'changed';
    }
    const revision = current.decisions.get(item.id);
    if (!revision) throw new Error('清单缺少材料版本');
    const answer = await input.decisions.answerAsUser(item.id, {
      option_id: item.option_id, note: null, materials_revision: revision,
    }, item.project_id);
    if (!answer.ok) return answer.code === 'not_found' ? 'changed' : 'failed';
    return answer.value.outcome === 'accepted' ? 'done' : 'changed';
  }

  return {
    pending: () => pending?.batch ?? null,
    async list(projectId, signal) {
      return reportNeeds(await prepare(projectId, signal), projectId, 'list');
    },
    async confirm({ projectId, requester, selection, signal }) {
      if (requester.kind === 'conversation' && ports.delegations.findByConversation(requester.conversation_id)) {
        throw new NeedsRequestError('被派出的对话不能请求一并确认。');
      }
      if (busy) throw new NeedsRequestError('已有一份清单在处理，请先在 Linnya 窗口中处理它。');
      busy = true;
      try {
        const plan = await prepare(projectId, signal, selection);
        signal.throwIfAborted();
        if (!plan.items.length) return reportNeeds(plan, projectId, 'empty');
        const batch = WorkbenchBatchSchema.parse({ id: randomUUID(), created_at: ports.now(), requester,
          items: plan.items, skipped: plan.skipped });
        const result = await new Promise<WorkbenchBatchResult | null>((resolve, reject) => {
          const withdraw = () => {
            pending = null;
            input.onChanged();
            reject(signal.reason);
          };
          signal.addEventListener('abort', withdraw, { once: true });
          pending = { batch, decisions: plan.decisions, finish: resolve, detach: () => signal.removeEventListener('abort', withdraw) };
          input.onChanged();
          void input.notify(batch.items.length).catch(error => ports.reportFailure('batch_notification', error));
        });
        return reportNeeds(plan, projectId, result ? 'completed' : 'cancelled', result ?? undefined);
      } finally {
        busy = false;
      }
    },
    async reply(id, { item_ids }) {
      const current = pending;
      if (!current || current.batch.id !== id) return 'closed';
      const selected = selectedBatchItems(current.batch.items, item_ids);
      if (!selected) return 'invalid';
      // 先收下用户的唯一答复，再做第一笔异步写。已确认的动作归用户，调用方此后断开不撤销它们。
      current.detach();
      pending = null;
      input.onChanged();
      const results: WorkbenchBatchResult['results'] = [];
      for (const item of selected) {
        try {
          results.push({ id: item.id, outcome: await apply(current, item) });
        } catch (error) {
          ports.reportFailure(`batch_${item.kind}:${item.id}`, error);
          results.push({ id: item.id, outcome: 'failed' });
        }
      }
      current.finish(item_ids === null ? null : { results });
      if (item_ids !== null) input.onChanged();
      return { results };
    },
  };
}

import { hasStaleDecisionMaterials, type DecisionCard } from '@app/schemas/conversation-decisions';
import type { WorkbenchNeed, WorkbenchProject } from '@app/schemas/workbench';
import type { WorkbenchBatch, WorkbenchBatchItem, WorkbenchBatchResult, WorkbenchBatchSkipReason } from '@app/schemas/workbench-batch';
import { NeedsRequestError, type BatchPlan, type BatchSelection, type NeedsReport } from '../definitions/workbenchBatch';
import type { InactiveTaskPlugin } from '../definitions/workbenchPorts';

type NeedsProject = Pick<WorkbenchProject, 'name' | 'project_id' | 'needs'>;

/** 只看当前项目：其他项目的情况不交给命令端。 */
export function inactiveTaskPlugin(projects: readonly Pick<WorkbenchProject, 'project_id' | 'tasks'>[], projectId: string): InactiveTaskPlugin | null {
  const tasks = projects.find(project => project.project_id === projectId)?.tasks;
  return tasks?.state === 'plugin_off' ? { name: tasks.plugin_name, installed: tasks.installed } : null;
}

/** 先在当前项目解释参数，不能通过 --except / --choose 试探其他项目是否存在某个编号。 */
export function selectBatchNeeds(projects: readonly NeedsProject[], projectId: string, selection?: BatchSelection) {
  const current = projects.find(project => project.project_id === projectId);
  if (!current) throw new NeedsRequestError('当前项目不存在。');
  const local = new Map(current.needs.map(need => [need.id, need]));
  if (selection) {
    for (const id of selection.except) {
      if (!local.has(id)) throw new NeedsRequestError(`当前项目没有待处理项 ${id}。`);
    }
    for (const id of selection.choices.keys()) {
      if (local.get(id)?.kind !== 'decision') throw new NeedsRequestError(`当前项目没有待处理的决策卡 ${id}。`);
      if (selection.except.has(id)) throw new NeedsRequestError(`不能同时排除和指定决策卡 ${id}。`);
    }
  }
  return (selection?.allProjects ? projects : [current]).flatMap(project => project.needs
    .filter(need => project !== current || !selection?.except.has(need.id))
    .map(need => ({ project, need })));
}

/** 方案只能来自提案。确认期间只认这里读到的版本，不能拿新版本替用户作决定。 */
export function buildBatchPlan(
  selected: ReturnType<typeof selectBatchNeeds>, cards: ReadonlyMap<string, DecisionCard>, choices?: ReadonlyMap<string, string>,
): BatchPlan {
  const items: WorkbenchBatchItem[] = [];
  const skipped: WorkbenchBatch['skipped'] = [];
  const decisions = new Map<string, string>();
  const kinds = new Map<string, WorkbenchNeed['kind']>();
  for (const { project, need } of selected) {
    const { id, kind } = need;
    // 回复合同只有条目号，不能让一次勾选落到两个来源。
    if (kinds.has(id)) throw new NeedsRequestError('待处理项编号重复，请在界面单独处理。');
    kinds.set(id, kind);
    const base = { id, project_id: project.project_id, project_name: project.name };
    const skip = (title: string | null, reason: WorkbenchBatchSkipReason) => skipped.push({ ...base, title, reason });
    switch (need.kind) {
      case 'approval': skip(need.description, 'command'); break;
      case 'question': skip(need.title, 'needs_answer'); break;
      case 'task': {
        // 退回给人的待办也出现在“需要你”里，但它没有可通过的交付。
        if (need.cause !== 'review') skip(need.title, 'needs_answer');
        else items.push({ ...base, kind: 'task', title: need.title, document_node_id: need.document_node_id,
          record_id: need.record_id, revision: need.revision });
        break;
      }
      case 'decision': {
        const card = cards.get(id);
        if (!card || card.project_id !== project.project_id || card.status !== 'open' || card.responsible !== 'user') {
          throw new NeedsRequestError('读取期间待处理项已改变，请重新查看。');
        }
        const optionId = choices?.get(id) ?? card.proposal.recommended_option_id;
        const option = card.proposal.options.find(candidate => candidate.id === optionId);
        if (optionId !== null && !option) throw new NeedsRequestError(`决策卡 ${id} 没有选项 ${optionId}。`);
        if (hasStaleDecisionMaterials(card.material_states)) skip(card.proposal.title, 'materials_changed');
        else if (!option) skip(card.proposal.title, 'no_recommendation');
        else {
          items.push({ ...base, kind: 'decision', title: card.proposal.title, conversation_id: card.conversation_id,
            option_id: option.id, option_label: option.label });
          decisions.set(id, card.materials_revision);
        }
        break;
      }
    }
  }
  return { items, skipped, decisions, kinds };
}

export function reportNeeds(plan: BatchPlan & Pick<NeedsReport, 'inactiveTaskPlugin'>, projectId: string, state: NeedsReport['state'], result?: WorkbenchBatchResult): NeedsReport {
  const entries: NeedsReport['entries'][number][] = [];
  const outcomes = new Map(result?.results.map(entry => [entry.id, entry.outcome]));
  for (const item of plan.items) {
    if (item.project_id !== projectId) continue;
    const { id, title, kind } = item;
    entries.push({ id, title, kind, ...(result ? { outcome: outcomes.get(id) ?? 'omitted' } : {}),
      ...(item.kind === 'task' ? { action: 'approve' } : { action: 'choose', option: `${item.option_label} (${item.option_id})` }) });
  }
  for (const item of plan.skipped) {
    if (item.project_id !== projectId) continue;
    const kind = plan.kinds.get(item.id);
    if (!kind) throw new Error('缺少待处理项类型');
    entries.push({ id: item.id, title: item.title, kind, action: item.reason });
  }
  return { entries, otherProjects: plan.items.length + plan.skipped.length - entries.length, state,
    inactiveTaskPlugin: plan.inactiveTaskPlugin };
}

export function selectedBatchItems(items: WorkbenchBatchItem[], ids: string[] | null) {
  if (ids === null) return [];
  const selected = new Set(ids);
  const targets = items.filter(item => selected.has(item.id));
  return targets.length === selected.size ? targets : null;
}

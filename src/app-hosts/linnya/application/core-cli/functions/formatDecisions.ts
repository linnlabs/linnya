import type { DecisionCard, DecisionMaterialState } from '@app/schemas/conversation-decisions';
import type { DecisionListing } from '../../conversation-decisions';

const HANDLER = { user: '用户', lead: '派出本对话的主控' } as const;
const MATERIAL_STATE: Record<DecisionMaterialState, string> = { current: '', changed: '（提卡后内容已变化）', missing: '（现已无法打开）' };
/** 外部 Agent 读到的状态说的是它自己，不提“原对话”。 */
const EXTERNAL_DELIVERY = { pending: '答复尚未读取', delivered: '答复已读取', failed: '答复尚未读取' } as const;
const DELIVERY = { pending: '等待送达原对话', delivered: '已送达原对话', failed: '未能送达原对话' } as const;

function optionText(card: DecisionCard, id: string | null): string {
  if (id === null) return '都没选';
  return `${card.proposal.options.find(option => option.id === id)?.label ?? id}（${id}）`;
}

function deliveryText(card: DecisionCard, answer: NonNullable<DecisionCard['answer']>): string {
  return (card.external_sender ? EXTERNAL_DELIVERY : DELIVERY)[answer.delivery];
}

function describeStatus({ card, delegationTitle }: DecisionListing): string {
  switch (card.status) {
    case 'open':
      if (card.responsible === 'user') return card.forward ? '已转交用户，等用户决定' : '等用户决定';
      return delegationTitle === null ? '等主控决定' : '等本对话决定';
    case 'answered': return card.answer ? `${card.answer.option_id === null ? '' : '已选 '}${optionText(card, card.answer.option_id)}，${deliveryText(card, card.answer)}` : '已答复';
    case 'withdrawn': return '已撤回';
    case 'replaced': return `已被 ${card.replaced_by ?? '新卡'} 替换`;
  }
}

/** 回执要让 Agent 当场知道接下来能怎么做，否则它容易轮询等答复，或当成已经获准。 */
export function formatDecisionCreated(card: DecisionCard, replaced: string | null): string {
  if (card.external_sender) {
    return [
      `已提交决策卡 ${card.id}「${card.proposal.title}」，等用户在 Linnya 里决定。${replaced ? `原卡 ${replaced} 已失效。` : ''}`,
      '告诉用户在 Linnya 的总览里决定，不要循环查询。',
      `想在答复后自动继续，请在后台运行 linnya decisions wait ${card.id}。用户答复时，它输出答复并结束。写法见 decisions --help。`,
      `没有在后台等待时，用户说已答复后，或你下次开工时，用 decisions show ${card.id} 读取。`,
      '读到答复之前，不要把推荐方案当成已经选定。',
    ].join('\n') + '\n';
  }
  return [
    `已提交决策卡 ${card.id}「${card.proposal.title}」，由${HANDLER[card.responsible]}处理。${replaced ? `原卡 ${replaced} 已失效。` : ''}`,
    '答复会自动送回本对话，不需要轮询。接下来二选一：',
    '- 必须等这个决定：用一句话说明在等什么，然后结束本轮。',
    `- 不必等：先告诉用户将按什么继续${card.proposal.meanwhile ? `（卡片写的是：${card.proposal.meanwhile}）` : ''}，再接着做；收到答复后按答复调整。`,
    '在答复送达前，不要把推荐方案当成已经选定。',
  ].join('\n') + '\n';
}

export function formatDecisionList(listings: readonly DecisionListing[], all: boolean): string {
  // 外部 Agent 没有自动送达，已答而未读的卡和待决定的一样要让它看见。
  const shown = all ? listings : listings.filter(({ card }) => card.status === 'open'
    || (card.external_sender !== null && card.answer?.delivery === 'pending'));
  if (shown.length === 0) return all ? '没有决策卡。\n' : '没有待决定的决策卡。加 --all 查看已结束的。\n';
  return shown.map(item => [
    item.card.id, describeStatus(item), item.card.proposal.title,
    ...(item.card.external_sender?.name ? [`由 ${item.card.external_sender.name} 提出`] : []),
    ...(item.delegationTitle === null ? [] : [`来自派出的对话「${item.delegationTitle}」`]),
  ].join(' | ')).join('\n') + '\n';
}

export function formatDecision(listing: DecisionListing): string {
  const { card, delegationTitle } = listing;
  const { proposal } = card;
  const hasLocalFiles = proposal.materials.some(material => material.kind === 'image'
    || (material.kind === 'file' && material.locator.startsWith('conversation:')));
  const stale = proposal.materials.flatMap((material, index) => {
    const state = card.material_states[index];
    return state === 'current' ? [] : [`- ${material.href}${MATERIAL_STATE[state]}`];
  });
  return [
    `${card.id}「${proposal.title}」`,
    `状态：${describeStatus(listing)}`,
    `materials_revision=${card.materials_revision}`,
    ...(delegationTitle === null ? [] : [`来自派出的对话「${delegationTitle}」（${card.conversation_id}）`]),
    proposal.body,
    ...(stale.length ? ['需重看的引用：', ...stale] : []),
    '选项：',
    ...proposal.options.map(option => `- ${option.id}：${option.label}${option.id === proposal.recommended_option_id ? '（推荐）' : ''}${option.detail ? `。${option.detail}` : ''}`),
    ...(proposal.meanwhile ? [`答复前先按此进行：${proposal.meanwhile}`] : []),
    // 图片路径属于提出它的对话，主控照着去读会找不到，或读到自己目录里的同名文件。
    ...(delegationTitle !== null && hasLocalFiles ? ['图片或文件保存在提出它的对话中，本对话无法直接读取；需要查看才能判断时，请转交用户。'] : []),
    ...(card.forward ? [`主控的建议：${card.forward.recommendation}`] : []),
    ...(card.answer ? [
      `答复：${optionText(card, card.answer.option_id)}，由${card.answer.answered_by === 'user' ? '用户' : '主控'}答复，${deliveryText(card, card.answer)}`,
      ...(card.answer.note ? [`补充说明：${card.answer.note}`] : []),
    ] : []),
  ].join('\n') + '\n';
}

export function formatDecisionWithdrawn(card: DecisionCard): string {
  return `已撤回决策卡 ${card.id}「${card.proposal.title}」，不再等待答复。\n`;
}

export function formatDecisionAnswered(card: DecisionCard, optionId: string | null): string {
  return `已答复决策卡 ${card.id}：${optionText(card, optionId)}。答复将自动送回提出它的对话，不需要另行转告。\n`;
}

export function formatDecisionForwarded(card: DecisionCard): string {
  return `已将决策卡 ${card.id}「${card.proposal.title}」连同你的建议转交用户，卡片会显示在本对话中。用户的答复直接送回提出它的对话，请勿再代为答复。\n`;
}

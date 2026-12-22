import type { CustomAgentChangeActor } from '@app/schemas/custom-agents';
import type { CustomAgentDetail } from '@app/schemas/custom-agent-requests';
import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';

const HAN_SPACE_HAN = /(\p{Script=Han}) (?=\p{Script=Han})/gu;

export interface FormatCustomAgentAttributionOptions {
  readonly formatTime: (timestampMs: number) => string;
  readonly message: CustomAgentMessageResolver;
}

/** 去掉相邻中文字之间的空格，保留中文与英文、数字之间的单个空格；英文文案原样返回。 */
export function tightenCjkAttributionSpacing(text: string): string {
  return text.replace(HAN_SPACE_HAN, '$1');
}

/** 将修改人合同映射为显示名：用户写“你”，Agent 写“Linnya”，外部工具写其名称。 */
export function formatCustomAgentActorName(
  actor: CustomAgentChangeActor,
  options: Pick<FormatCustomAgentAttributionOptions, 'message'>,
): string {
  if (actor.kind === 'user') return options.message('customAgents.actor.you');
  if (actor.kind === 'agent') return 'Linnya';
  const externalName = actor.name?.trim();
  return externalName || options.message('customAgents.actor.externalUnknown');
}

/**
 * 编辑页标题下方的修改人文案。
 * 只有一版时只写创建；发生过修改时写“创建 · 修改”，中文与英文/数字之间留一个空格、中文之间不留。
 */
export function formatCustomAgentAttribution(
  detail: Pick<CustomAgentDetail, 'version' | 'created_by' | 'created_at' | 'updated_by' | 'updated_at'>,
  options: FormatCustomAgentAttributionOptions,
): string {
  const creator = formatCustomAgentActorName(detail.created_by, options);
  const createdTime = options.formatTime(detail.created_at);
  const created = tightenCjkAttributionSpacing(
    options.message('customAgents.attribution.created', { actor: creator, time: createdTime }),
  );

  if (detail.version <= 1) return created;

  const updater = formatCustomAgentActorName(detail.updated_by, options);
  const updatedTime = options.formatTime(detail.updated_at);
  const updated = tightenCjkAttributionSpacing(
    options.message('customAgents.attribution.updated', { actor: updater, time: updatedTime }),
  );

  return options.message('customAgents.attribution.join', { created, updated });
}

import type { CustomAgentChangeActor } from '@app/schemas/custom-agents';
import type { CustomAgentDetail } from '@app/schemas/custom-agent-requests';
import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';

const ENDS_WITH_ASCII_WORD = /[A-Za-z0-9]$/u;

export interface FormatCustomAgentAttributionOptions {
  readonly formatTime: (timestampMs: number) => string;
  readonly message: CustomAgentMessageResolver;
  readonly resolveAgentName?: (agentId: string) => string | null;
}

/** 将修改人合同映射为显示名：用户写“你”，默认 Agent 写“Linnya”，外部工具写其名称。 */
export function formatCustomAgentActorName(
  actor: CustomAgentChangeActor,
  options: Pick<FormatCustomAgentAttributionOptions, 'message' | 'resolveAgentName'>,
): string {
  if (actor.kind === 'user') return options.message('customAgents.actor.you');
  if (actor.kind === 'agent') {
    if (actor.agentId === null) return 'Linnya';
    return options.resolveAgentName?.(actor.agentId) ?? 'Linnya';
  }
  const externalName = actor.name?.trim();
  return externalName || options.message('customAgents.actor.externalUnknown');
}

/**
 * 编辑页标题下方的修改人文案。
 * 只有一版时只写创建；发生过修改时写“创建 · 修改”，拉丁名与中文之间补自然空格（如“Linnya 于昨天修改”）。
 */
export function formatCustomAgentAttribution(
  detail: Pick<CustomAgentDetail, 'version' | 'created_by' | 'created_at' | 'updated_by' | 'updated_at'>,
  options: FormatCustomAgentAttributionOptions,
): string {
  const creator = formatCustomAgentActorName(detail.created_by, options);
  const createdTime = options.formatTime(detail.created_at);
  const createdKey = ENDS_WITH_ASCII_WORD.test(creator)
    ? 'customAgents.attribution.createdSpaced'
    : 'customAgents.attribution.created';
  const created = options.message(createdKey, { actor: creator, time: createdTime });

  if (detail.version <= 1) return created;

  const updater = formatCustomAgentActorName(detail.updated_by, options);
  const updatedTime = options.formatTime(detail.updated_at);
  const updatedKey = ENDS_WITH_ASCII_WORD.test(updater)
    ? 'customAgents.attribution.updatedSpaced'
    : 'customAgents.attribution.updated';
  const updated = options.message(updatedKey, { actor: updater, time: updatedTime });

  return options.message('customAgents.attribution.join', { created, updated });
}

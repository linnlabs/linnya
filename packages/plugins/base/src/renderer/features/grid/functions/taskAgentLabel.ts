import type { BaseGridTaskHandler, BaseGridTaskRowState } from '../../../../shared/definitions/tasks';
import { formatGridMessage, type GridTranslateFn } from '../definitions/gridMessages';

/** 执行者的名字：有自报名称或登记名称就用它，外部 Agent 没报名称时写“外部 Agent”。早期交接没有这些信息，返回 null。 */
export function handlerAgentLabel(
  handler: Pick<BaseGridTaskHandler, 'agentLabel' | 'external'> | null | undefined,
  translate: GridTranslateFn
): string | null {
  if (!handler) return null;
  return handler.agentLabel ?? (handler.external ? formatGridMessage(translate, 'base.grid.assignee.external') : null);
}

/** 确认框里称呼当前领取者，和行内显示同一个名字；未领取时为 null。 */
export function claimantName(
  state: Pick<BaseGridTaskRowState, 'claimantLabel' | 'handler'>,
  translate: GridTranslateFn
): string | null {
  return state.claimantLabel && (handlerAgentLabel(state.handler, translate) ?? state.claimantLabel);
}

/**
 * 与对话标题并排显示时的执行者名称。
 * 外部终端新建的对话，标题本来就以它的名称开头（“名称 · 时间”），再写一遍只会读成重复。
 */
export function agentLabelBesideConversation(
  agentLabel: string | null | undefined,
  conversationTitle: string | null | undefined
): string | null {
  if (!agentLabel || conversationTitle?.startsWith(`${agentLabel} · `)) return null;
  return agentLabel;
}

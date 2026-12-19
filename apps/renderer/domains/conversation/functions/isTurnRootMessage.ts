import type { BaseMessage } from '../types';

/**
 * 一轮从哪条消息开始：用户消息，或叫醒一次运行的系统提醒；到下一条这样的消息之前结束。
 * 运行中途送达的插话和提醒属于那次运行的中间，不开启新一轮。
 *
 * 折叠、视觉轮次、运行计时和历史窗口都按这一条划分，这一轮的结算也写在这条消息上。
 * 后端按轮次读取历史时用同一口径（ui-projection 的 TURN_ROOT_SQL），改一处要改两处。
 */
export function isTurnRootMessage(
  message: BaseMessage,
): message is Extract<BaseMessage, { type: 'user_input' | 'context_injection' }> {
  if (message.type === 'user_input') return message.metadata?.delivery !== 'mid_run';
  return message.type === 'context_injection' && message.metadata.opens_turn === true;
}

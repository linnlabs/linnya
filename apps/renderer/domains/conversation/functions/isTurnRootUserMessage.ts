import type { BaseMessage, UserMessage } from '../types';

/**
 * 一轮从一条用户消息开始，到下一条用户消息之前结束。运行中途送达的插话属于那次运行的中间，不开启新一轮。
 * 折叠投影与历史窗口都按这一条划分轮次；后端读取“窗口之前最近的一轮”时用的是同一口径。
 */
export function isTurnRootUserMessage(message: BaseMessage): message is UserMessage {
  return message.type === 'user_input' && message.metadata?.delivery !== 'mid_run';
}

import type { CommandExecutionActivityState } from '../definitions/commandExecutionReservation';

/** 只有已经或即将持有进程资源的状态才占运行名额；收尾未确认的 stopping 也必须继续占着。 */
export function doesCommandExecutionOccupySlot(state: CommandExecutionActivityState): boolean {
  return state === 'starting' || state === 'running' || state === 'stopping';
}

import { doesCommandExecutionOccupySlot } from '../../../../../../domains/commands';
import type { LocalCommandExecutionEntry } from '../definitions/localCommandExecutionEntry';

export type LocalCommandStartQueueOutcome = 'admitted' | 'withdrawn' | 'timed_out';

interface WaitingStart {
  readonly entry: LocalCommandExecutionEntry;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly resolve: (outcome: LocalCommandStartQueueOutcome) => void;
}

export interface LocalCommandStartQueue {
  /** 有空名额且无人排队时同步转入 starting；返回 false 时 entry 状态不变。 */
  tryStart(entry: LocalCommandExecutionEntry): boolean;
  /** 排到队尾；`admitted` 时 entry 已经转入 starting，不存在“叫到号但名额又被抢走”的空窗。 */
  waitForSlot(
    entry: LocalCommandExecutionEntry,
    maximumWaitMs: number,
  ): Promise<LocalCommandStartQueueOutcome>;
  /** entry 离开活动记录后调用：撤下仍在排队的它，并让后面的命令补上空出的名额。 */
  onEntryRemoved(entry: LocalCommandExecutionEntry): void;
}

/**
 * 运行名额只由活动记录的状态推算，不另存计数：停止失败的命令会一直留在活动记录里，
 * 独立计数很容易在那条路径上多退一次名额。
 */
export function createLocalCommandStartQueue(input: {
  readonly maximumActiveExecutions: number;
  readonly readActiveEntries: () => Iterable<LocalCommandExecutionEntry>;
}): LocalCommandStartQueue {
  const waiting: WaitingStart[] = [];

  function hasFreeSlot(): boolean {
    let occupied = 0;
    for (const entry of input.readActiveEntries()) {
      if (doesCommandExecutionOccupySlot(entry.state)) occupied += 1;
    }
    return occupied < input.maximumActiveExecutions;
  }

  function leaveQueue(waiter: WaitingStart, outcome: LocalCommandStartQueueOutcome): void {
    waiting.splice(waiting.indexOf(waiter), 1);
    clearTimeout(waiter.timer);
    waiter.resolve(outcome);
  }

  function admitWaiting(): void {
    for (let next = waiting[0]; next && hasFreeSlot(); next = waiting[0]) {
      next.entry.state = 'starting';
      leaveQueue(next, 'admitted');
    }
  }

  return Object.freeze({
    tryStart(entry: LocalCommandExecutionEntry): boolean {
      // 有人在排队就不能插队，否则新命令不断到来时，先到的会一直等下去。
      if (waiting.length > 0 || !hasFreeSlot()) return false;
      entry.state = 'starting';
      return true;
    },

    waitForSlot(
      entry: LocalCommandExecutionEntry,
      maximumWaitMs: number,
    ): Promise<LocalCommandStartQueueOutcome> {
      entry.state = 'queued';
      return new Promise((resolve) => {
        const waiter: WaitingStart = {
          entry,
          timer: setTimeout(() => leaveQueue(waiter, 'timed_out'), maximumWaitMs),
          resolve,
        };
        waiting.push(waiter);
      });
    },

    onEntryRemoved(entry: LocalCommandExecutionEntry): void {
      const withdrawn = waiting.find(waiter => waiter.entry === entry);
      if (withdrawn) leaveQueue(withdrawn, 'withdrawn');
      admitWaiting();
    },
  });
}

import type { Ref, ComputedRef } from 'vue';
import { createRunCardsCache } from '../../../shared/run-cards/runCardsCache';
import { useRunCards } from '../../../shared/run-cards/useRunCards';
import type { RunScheduledTaskCard } from '../definitions/runScheduledTasks';
import { findRunScheduledTasksPort } from '../registry/runScheduledTasksPort';

const cache = createRunCardsCache<RunScheduledTaskCard>();

export interface RunScheduledTasksState {
  readonly cards: ComputedRef<readonly RunScheduledTaskCard[]>;
  act(card: RunScheduledTaskCard, actionId: string): Promise<void>;
}

/** 一轮回复结束后读这轮建了或改了哪些定时任务；任务有变化时重读，卡片显示当前事实。 */
export function useRunScheduledTasks(input: {
  readonly conversationId: string | null;
  readonly rootRunIds: Ref<readonly string[]>;
  readonly enabled: Ref<boolean>;
}): RunScheduledTasksState {
  return useRunCards({
    label: 'RunScheduledTasks',
    port: findRunScheduledTasksPort(),
    cache,
    ...input,
  });
}

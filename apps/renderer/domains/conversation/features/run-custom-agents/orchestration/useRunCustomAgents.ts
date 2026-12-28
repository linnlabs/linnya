import type { ComputedRef, Ref } from 'vue';
import { createRunCardsCache } from '../../../shared/run-cards/runCardsCache';
import { useRunCards } from '../../../shared/run-cards/useRunCards';
import type { RunCustomAgentCard } from '../definitions/runCustomAgents';
import { findRunCustomAgentsPort } from '../registry/runCustomAgentsPort';

const cache = createRunCardsCache<RunCustomAgentCard>();

export interface RunCustomAgentsState {
  readonly cards: ComputedRef<readonly RunCustomAgentCard[]>;
  act(card: RunCustomAgentCard, actionId: string): Promise<void>;
}

/** 一轮回复结束后读这轮建了或改了哪些用户 Agent；Agent 有变化时重读，卡片显示当前事实。 */
export function useRunCustomAgents(input: {
  readonly conversationId: string | null;
  readonly rootRunIds: Ref<readonly string[]>;
  readonly enabled: Ref<boolean>;
}): RunCustomAgentsState {
  return useRunCards({
    label: 'RunCustomAgents',
    port: findRunCustomAgentsPort(),
    cache,
    ...input,
  });
}

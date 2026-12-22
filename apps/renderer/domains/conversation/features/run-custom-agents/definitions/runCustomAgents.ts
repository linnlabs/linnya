import type { CustomAgentColor, CustomAgentIcon } from '@app/schemas/custom-agents';

export interface RunCustomAgentCardAction {
  readonly id: string;
  readonly label: string;
  readonly variant: 'secondary' | 'ghost';
}

/** 一轮回复里用户自建 Agent 被建了、改了或删除时，回答末尾的一张 Agent 卡片。 */
export interface RunCustomAgentCard {
  readonly agentId: string;
  readonly name: string;
  readonly icon: CustomAgentIcon;
  readonly color: CustomAgentColor;
  readonly deleted: boolean;
  /** 第二行：新建时为说明，修改时为已修改字段，已删除时为“已删除”。 */
  readonly summary: string | null;
  /** 第三行：新建时的项目、模型权限与技能摘要。 */
  readonly detail: string | null;
  readonly actions: readonly RunCustomAgentCardAction[];
}

export interface RunCustomAgentsRequest {
  readonly conversationId: string;
  readonly rootRunIds: readonly string[];
}

export interface RunCustomAgentsPort {
  list(request: RunCustomAgentsRequest): Promise<readonly RunCustomAgentCard[]>;
  act(card: RunCustomAgentCard, actionId: string, request: RunCustomAgentsRequest): Promise<void>;
  /** Agent 有变化时回调，用于刷新卡片；返回取消订阅。 */
  watch(onChange: () => void): () => void;
}

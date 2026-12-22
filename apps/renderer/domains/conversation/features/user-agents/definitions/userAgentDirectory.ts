import type { ComputedRef } from 'vue';
import type { CustomAgentColor, CustomAgentIcon } from '@app/schemas/custom-agents';

/** 对话里展示一位用户创建的 Agent；agentId 是运行时身份 `custom:<编号>`。 */
export interface UserAgentEntry {
  readonly agentId: string;
  readonly name: string;
  readonly description: string;
  readonly icon: CustomAgentIcon;
  readonly color: CustomAgentColor;
  readonly projectIds: readonly string[];
}

export interface UserAgentLookup {
  readonly agentId?: string | null;
  readonly name?: string | null;
}

/** 只读名录端口；实现位于 app 层，Conversation 不直接读取自定义 Agent 的 store。 */
export interface UserAgentDirectoryPort {
  readonly agents: ComputedRef<readonly UserAgentEntry[]>;
}

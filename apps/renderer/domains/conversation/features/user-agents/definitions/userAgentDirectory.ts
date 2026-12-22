import type { ComputedRef } from 'vue';
import type {
  CustomAgentColor,
  CustomAgentIcon,
  CustomAgentModel,
  CustomAgentPermissionCap,
} from '@app/schemas/custom-agents';

export const CUSTOM_AGENT_RUNTIME_PREFIX = 'custom:' as const;

export function isCustomAgentRuntimeId(agentId: string | null | undefined): agentId is `custom:${string}` {
  return typeof agentId === 'string'
    && agentId.startsWith(CUSTOM_AGENT_RUNTIME_PREFIX)
    && agentId.length > CUSTOM_AGENT_RUNTIME_PREFIX.length;
}

export function parseCustomAgentRuntimeId(agentId: string | null | undefined): string | null {
  return isCustomAgentRuntimeId(agentId)
    ? agentId.slice(CUSTOM_AGENT_RUNTIME_PREFIX.length)
    : null;
}

/** 对话里展示一位用户创建的 Agent；agentId 是运行时身份 `custom:<编号>`。 */
export interface UserAgentEntry {
  readonly agentId: string;
  readonly name: string;
  readonly description: string;
  readonly icon: CustomAgentIcon;
  readonly color: CustomAgentColor;
  readonly projectIds: readonly string[];
  readonly model: CustomAgentModel;
  readonly permissionCap: CustomAgentPermissionCap;
}

export interface UserAgentProjectSummary {
  readonly id: string;
  readonly name: string;
}

export interface UserAgentLookup {
  readonly agentId?: string | null;
  readonly name?: string | null;
}

/** 只读名录端口；实现位于 app 层，Conversation 不直接读取自定义 Agent 的 store。 */
export interface UserAgentDirectoryPort {
  readonly agents: ComputedRef<readonly UserAgentEntry[]>;
  /** 列表读取成功后才为 true；未就绪时不把历史记录里的自定义 Agent 判为已删除或拦截发送，交给后端判断。 */
  readonly ready: ComputedRef<boolean>;
  /** 当前工作区项目顺序与名称，供 @ 与“+”菜单按项目分组。 */
  readonly projects: ComputedRef<readonly UserAgentProjectSummary[]>;
  /** 查询已软删除或已清理的用户 Agent 名字；查不到或非用户 Agent 返回 null。 */
  readonly resolveDeletedAgentName: (agentId: string) => Promise<string | null>;
}

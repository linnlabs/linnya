import type { Component } from 'vue';
import type {
  CustomAgentColor,
  CustomAgentIcon,
  CustomAgentModel,
  CustomAgentPermissionCap,
  CustomAgentSkills,
} from '@app/schemas/custom-agents';

/** 编辑页表单草稿；新建时 icon 为 null，由名称实时派生。 */
export interface CustomAgentDraft {
  readonly name: string;
  readonly description: string;
  readonly systemPrompt: string;
  readonly icon: CustomAgentIcon | null;
  readonly color: CustomAgentColor;
  readonly skillsMode: CustomAgentSkills['mode'];
  readonly selectedSkills: readonly string[];
  readonly model: CustomAgentModel;
  readonly permissionCap: CustomAgentPermissionCap;
  readonly invocable: boolean;
  readonly canDelegate: boolean;
  readonly projectIds: readonly string[];
}

export interface CustomAgentFieldErrors {
  readonly name?: string;
  readonly description?: string;
  readonly systemPrompt?: string;
  readonly skills?: string;
  readonly projectIds?: string;
}

/** 列表页“内置”组里的一行，来自与对话输入框“+”菜单一致的注册表。 */
export interface BuiltinAgentSummary {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly iconComponent?: Component;
}

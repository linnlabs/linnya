import type { Component } from 'vue';
import { compareCommandPermissionLevels, type CommandPermissionLevel } from '@app/schemas/commands';
import { defaultCustomAgentIcon, type CustomAgentPermissionCap } from '@app/schemas/custom-agents';
import type { ModelPickerSnapshot } from '@app/schemas/model-picker';
import type { ScheduledTaskAgent } from '@app/schemas/scheduled-tasks';
import type { CustomSelectOption } from '@linnya/renderer-ui';
import { resolveConversationModelStatus } from '@/domains/model-configuration';
import {
  createUserAgentAvatarIcon,
  groupUserAgentsByProject,
  type UserAgentEntry,
  type UserAgentProjectSummary,
} from '@/domains/conversation/features/user-agents';

const PERMISSION_LEVELS: readonly CommandPermissionLevel[] = ['read_only', 'standard', 'full_access'];

export interface ScheduledTaskAgentOptionIcons {
  readonly defaultIcon: Component;
  readonly researchIcon: Component;
  readonly otherProjectsIcon: Component;
  readonly avatarClassName: string;
  readonly folderClassName: string;
}

export interface BuildScheduledTaskAgentOptionsInput {
  readonly agents: readonly UserAgentEntry[];
  readonly projects: readonly UserAgentProjectSummary[];
  readonly projectId: string | null;
  readonly deletedAgent?: { readonly value: ScheduledTaskAgent; readonly label: string } | null;
  readonly labels: {
    readonly agentDefault: string;
    readonly agentResearch: string;
    readonly otherProjectsSubmenu: string;
  };
  readonly icons: ScheduledTaskAgentOptionIcons;
}

/**
 * 定时任务表单的 Agent 选项：
 * 1. 编辑已删除 Agent 的旧任务时，顶部追加禁用的“{name}（已删除）”；
 * 2. 默认 Agent、研究 Agent；没有自定义 Agent 时保持纯文字两项与原样一致；
 * 3. 有自定义 Agent 时加分隔线，依次列所选项目、不限项目，以及按项目分组的“其他项目的 Agent”子菜单。
 */
export function buildScheduledTaskAgentOptions(
  input: BuildScheduledTaskAgentOptionsInput,
): CustomSelectOption<ScheduledTaskAgent>[] {
  const { agents, projects, projectId, deletedAgent, labels, icons } = input;
  const hasCustomAgents = agents.length > 0;
  const options: CustomSelectOption<ScheduledTaskAgent>[] = [];

  if (deletedAgent) {
    options.push({
      value: deletedAgent.value,
      text: deletedAgent.label,
      disabled: true,
      ...(hasCustomAgents
        ? {
            iconComponent: createUserAgentAvatarIcon(defaultCustomAgentIcon(deletedAgent.label), { background: 'gray', tone: 'soft', glyph: null }, 20),
            iconClassName: icons.avatarClassName,
          }
        : {}),
    });
  }

  options.push(
    {
      value: 'default',
      text: labels.agentDefault,
      ...(hasCustomAgents
        ? { iconComponent: icons.defaultIcon, iconClassName: icons.avatarClassName }
        : {}),
    },
    {
      value: 'research',
      text: labels.agentResearch,
      ...(hasCustomAgents
        ? { iconComponent: icons.researchIcon, iconClassName: icons.avatarClassName }
        : {}),
    },
  );

  if (!hasCustomAgents) return options;

  const toUserAgentOption = (agent: UserAgentEntry): CustomSelectOption<ScheduledTaskAgent> => ({
    value: agent.agentId,
    text: agent.name,
    iconComponent: createUserAgentAvatarIcon(agent.icon, agent.color, 20),
    iconClassName: icons.avatarClassName,
  });

  const grouped = groupUserAgentsByProject({
    agents,
    currentProjectId: projectId,
    projects,
  });

  options.push({ isSeparator: true });
  for (const agent of grouped.thisProject) {
    options.push(toUserAgentOption(agent));
  }
  for (const agent of grouped.allProjects) {
    options.push(toUserAgentOption(agent));
  }

  if (grouped.otherProjects.length > 0) {
    const otherChildren: CustomSelectOption<ScheduledTaskAgent>[] = [];
    for (const group of grouped.otherProjects) {
      if (otherChildren.length > 0) {
        otherChildren.push({ isSeparator: true });
      }
      otherChildren.push({ isGroup: true, label: group.project.name });
      for (const agent of group.agents) {
        otherChildren.push(toUserAgentOption(agent));
      }
    }
    options.push({
      text: labels.otherProjectsSubmenu,
      iconComponent: icons.otherProjectsIcon,
      iconClassName: icons.folderClassName,
      children: otherChildren,
    });
  }

  return options;
}

/** 实际生效的命令权限：在任务档位与 Agent 权限上限之间取较低者。 */
export function resolveScheduledTaskEffectivePermission(
  taskPermission: CommandPermissionLevel,
  permissionCap: CustomAgentPermissionCap | null | undefined,
): CommandPermissionLevel {
  if (!permissionCap || permissionCap === 'inherit') return taskPermission;
  return compareCommandPermissionLevels(taskPermission, permissionCap) > 0
    ? permissionCap
    : taskPermission;
}

export type ScheduledTaskFormModelState =
  | { readonly locked: false }
  | {
      readonly locked: true;
      readonly displayText: string;
      readonly tooltip: string;
    };

/**
 * 推导表单模型选择器的锁定显示态，不改写用户自己选过的模型值；
 * 切回不固定模型的 Agent 时自动恢复用户原选择，保存也始终传用户原选择。
 */
export function resolveScheduledTaskFormModel(input: {
  readonly selectedAgent: UserAgentEntry | null;
  readonly pickerSnapshot: ModelPickerSnapshot | null;
  readonly resolveCatalogModelName: (modelConfigId: string) => string | null;
  readonly labels: {
    readonly fixedByAgent: (agentName: string) => string;
    readonly loading: string;
    readonly modelUnavailable: string;
  };
}): ScheduledTaskFormModelState {
  const { selectedAgent, pickerSnapshot, resolveCatalogModelName, labels } = input;
  if (!selectedAgent || selectedAgent.model.kind !== 'fixed') {
    return { locked: false };
  }

  const modelConfigId = selectedAgent.model.modelConfigId;
  const tooltip = labels.fixedByAgent(selectedAgent.name);
  // 模型列表还没读完时不能判为不可用。
  if (pickerSnapshot === null) {
    return { locked: true, displayText: resolveCatalogModelName(modelConfigId) ?? labels.loading, tooltip };
  }
  const status = resolveConversationModelStatus(pickerSnapshot, modelConfigId);
  return {
    locked: true,
    displayText: status.available && status.displayName ? status.displayName : labels.modelUnavailable,
    tooltip,
  };
}

/** 生成权限选择器选项；超出所选 Agent 权限上限的档位禁用并写明原因。 */
export function buildScheduledTaskPermissionOptions(input: {
  readonly selectedAgent: UserAgentEntry | null;
  readonly levelLabel: (level: CommandPermissionLevel) => string;
  readonly levelDescription: (level: CommandPermissionLevel) => string;
  readonly exceedsCapReason: (agentName: string) => string;
}): CustomSelectOption<CommandPermissionLevel>[] {
  const { selectedAgent, levelLabel, levelDescription, exceedsCapReason } = input;
  const cap = selectedAgent && selectedAgent.permissionCap !== 'inherit'
    ? selectedAgent.permissionCap
    : null;

  return PERMISSION_LEVELS.map((level) => {
    const exceedsCap = cap !== null && compareCommandPermissionLevels(level, cap) > 0;
    return {
      value: level,
      text: levelLabel(level),
      description: levelDescription(level),
      ...(level === 'full_access' ? { variant: 'warning' as const } : {}),
      ...(exceedsCap && selectedAgent
        ? { disabled: true, disabledReason: exceedsCapReason(selectedAgent.name) }
        : {}),
    };
  });
}

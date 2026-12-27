import type {
  CustomAgentModel,
  CustomAgentPermissionCap,
  CustomAgentSkills,
} from '@app/schemas/custom-agents';
import { formatAgentProjectSummary, type CustomAgentMessageResolver } from '@/domains/custom-agents';

export interface RunCustomAgentDetailLineInput {
  readonly projectIds: readonly string[];
  readonly resolveProjectName: (projectId: string) => string | null;
  readonly model: CustomAgentModel;
  readonly modelName?: string | null;
  readonly permissionCap: CustomAgentPermissionCap;
  readonly skills: CustomAgentSkills;
}

function permissionCapLabel(
  permissionCap: CustomAgentPermissionCap,
  message: CustomAgentMessageResolver,
): string {
  switch (permissionCap) {
    case 'inherit': return message('customAgents.editor.permissionFollow');
    case 'standard': return message('customAgents.editor.permissionStandard');
    case 'read_only': return message('customAgents.editor.permissionReadOnly');
  }
}

function skillsLabel(
  skills: CustomAgentSkills,
  message: CustomAgentMessageResolver,
): string {
  switch (skills.mode) {
    case 'all': return message('customAgents.card.skillsAll');
    case 'none': return message('customAgents.card.skillsNone');
    case 'selected': return message('customAgents.card.skillsCount', { count: skills.names.length });
  }
}

/** 新建 Agent 卡片第三行：项目 · 模型和权限 · 技能。 */
export function formatRunCustomAgentDetailLine(
  input: RunCustomAgentDetailLineInput,
  message: CustomAgentMessageResolver,
): string {
  const separator = message('customAgents.card.separator');
  const projects = formatAgentProjectSummary(input.projectIds, input.resolveProjectName, {
    allProjectsLabel: message('customAgents.allProjects'),
    separator: message('customAgents.projectSeparator'),
  });
  const modelAndPermission = input.model.kind === 'inherit' && input.permissionCap === 'inherit'
    ? message('customAgents.card.modelAndPermissionFollow')
    : [
        message('customAgents.card.modelLine', {
          model: input.model.kind === 'inherit'
            ? message('customAgents.editor.modelFollow')
            : input.modelName?.trim() || message('customAgents.card.modelUnavailable'),
        }),
        message('customAgents.card.permissionLine', {
          permission: permissionCapLabel(input.permissionCap, message),
        }),
      ].join(separator);
  return [projects, modelAndPermission, skillsLabel(input.skills, message)]
    .filter(segment => segment.length > 0)
    .join(separator);
}

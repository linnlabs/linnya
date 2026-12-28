import type {
  CustomAgent,
  CustomAgentIcon,
  CustomAgentModel,
  CustomAgentPermissionCap,
  CustomAgentSkills,
} from '@app/schemas/custom-agents';
import type { CustomAgentFailure } from 'src/domains/custom-agents';
import { formatAgentBackgroundColor, formatAgentIconColor } from './agentColors';

export interface AgentListEntry {
  readonly agent: CustomAgent;
  readonly otherProjects: boolean;
}

function projectLabel(projectId: string, projectNames: ReadonlyMap<string, string>): string {
  const name = projectNames.get(projectId);
  return name ? `${name} (${projectId})` : projectId;
}

export function formatAgentIcon(icon: CustomAgentIcon): string {
  switch (icon.kind) {
    case 'builtin': return `builtin:${icon.id}`;
    case 'portrait': return `portrait:${icon.id}${icon.background === null ? '' : `:${icon.background}`}`;
    case 'text': return `text:${icon.text}`;
  }
}

export function formatAgentSkills(skills: CustomAgentSkills): string {
  return skills.mode === 'selected' ? skills.names.join(',') : skills.mode;
}

export function formatAgentModel(model: CustomAgentModel): string {
  return model.kind === 'inherit' ? 'follow' : model.modelConfigId;
}

export function formatAgentPermission(permission: CustomAgentPermissionCap): string {
  return permission === 'inherit' ? 'follow' : permission;
}

export function formatAgentProjects(projectIds: readonly string[], projectNames: ReadonlyMap<string, string>): string {
  if (projectIds.length === 0) return 'all';
  return projectIds.map(projectId => projectLabel(projectId, projectNames)).join(', ');
}

function projectJson(projectIds: readonly string[], projectNames: ReadonlyMap<string, string>) {
  return projectIds.map(projectId => ({ id: projectId, name: projectNames.get(projectId) ?? null }));
}

export function formatAgentShow(
  agent: CustomAgent,
  projectNames: ReadonlyMap<string, string>,
  json: boolean,
): string {
  const definition = agent.definition;
  if (json) {
    return `${JSON.stringify({
      id: agent.id,
      version: agent.version,
      name: definition.name,
      description: definition.description,
      icon: definition.icon,
      color: definition.color,
      skills: definition.skills,
      model: definition.model,
      permission: formatAgentPermission(definition.permissionCap),
      projectIds: definition.projectIds,
      projects: projectJson(definition.projectIds, projectNames),
      callable: definition.invocable,
      canDelegate: definition.canDelegate,
      promptLength: definition.systemPrompt.length,
    })}\n`;
  }
  return [
    `id: ${agent.id}`,
    `version: ${agent.version}`,
    `name: ${definition.name}`,
    `description: ${definition.description}`,
    `icon: ${formatAgentIcon(definition.icon)}`,
    // 手绘人物不用这两个颜色，列出来会让人以为改了有效果。
    ...(definition.icon.kind === 'portrait' ? [] : [
      `color: ${formatAgentBackgroundColor(definition.color)}`,
      `icon color: ${formatAgentIconColor(definition.color.glyph)}`,
    ]),
    `skills: ${formatAgentSkills(definition.skills)}`,
    `model: ${formatAgentModel(definition.model)}`,
    `permission: ${formatAgentPermission(definition.permissionCap)}`,
    `projects: ${formatAgentProjects(definition.projectIds, projectNames)}`,
    `callable: ${definition.invocable ? 'on' : 'off'}`,
    `canDelegate: ${definition.canDelegate ? 'on' : 'off'}`,
    `prompt: ${definition.systemPrompt.length} characters`,
  ].join('\n') + '\n';
}

export function formatAgentList(
  entries: readonly AgentListEntry[],
  projectNames: ReadonlyMap<string, string>,
  json: boolean,
): string {
  if (json) {
    return `${JSON.stringify(entries.map(({ agent, otherProjects }) => {
      const definition = agent.definition;
      return {
        id: agent.id,
        version: agent.version,
        name: definition.name,
        description: definition.description,
        icon: definition.icon,
        color: definition.color,
        projectIds: definition.projectIds,
        projects: projectJson(definition.projectIds, projectNames),
        otherProjects,
      };
    }))}\n`;
  }
  if (entries.length === 0) return 'No custom agents.\n';
  return entries.map(({ agent, otherProjects }) => {
    const mark = otherProjects
      ? `  [other projects: ${agent.definition.projectIds.map(id => projectNames.get(id) ?? id).join(', ')}]`
      : '';
    return `${agent.id}  ${agent.definition.name}  ${agent.definition.description}${mark}`;
  }).join('\n') + '\n';
}

export function formatAgentFailure(failure: CustomAgentFailure): string {
  switch (failure.code) {
    case 'name_conflict':
      return `name_conflict The name "${failure.name}" is already used by another agent or by a built-in agent.\n`;
    case 'version_conflict':
      return `version_conflict Agent version changed; current version is ${failure.currentVersion}. Run \`linnya agents show <id>\` and retry with --version ${failure.currentVersion}.\n`;
    case 'not_found':
      return 'not_found No custom agent with that id.\n';
    case 'deleted':
      return `deleted This agent was deleted at ${failure.deletedAt}.\n`;
    case 'purged':
      return 'purged This agent was cleared after its recovery window.\n';
    case 'restore_expired':
      return `restore_expired The recovery window ended at ${failure.deletedAt}.\n`;
    case 'not_deleted':
      return 'not_deleted This agent is not deleted.\n';
    case 'project_not_found':
      return `project_not_found Unknown project IDs: ${failure.projectIds.join(', ')}.\n`;
  }
}

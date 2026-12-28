import type { CustomAgentChangeActor, CustomAgentDefinition } from '@app/schemas/custom-agents';
import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';
import { formatCustomAgentActorName, tightenCjkAttributionSpacing } from './customAgentAttribution';
import type { CustomAgentCatalogModelSummary } from './customAgentEditorOptions';

export interface VersionSettingRow {
  readonly key: 'model' | 'permission' | 'skills' | 'projects' | 'invocable' | 'canDelegate';
  readonly label: string;
  readonly value: string;
}

/** 历史版本头部的说明行：“{谁} {时间} 保存”。 */
export function formatVersionSavedSubtitle(
  input: { readonly changedBy: CustomAgentChangeActor; readonly createdAt: number },
  options: {
    readonly formatTime: (timestampMs: number) => string;
    readonly message: CustomAgentMessageResolver;
  },
): string {
  const actor = formatCustomAgentActorName(input.changedBy, { message: options.message });
  const time = options.formatTime(input.createdAt);
  return tightenCjkAttributionSpacing(
    options.message('customAgents.history.savedSubtitle', { actor, time }),
  );
}

/** 版本列表每行的第二行次要文字：普通保存写保存者，由恢复产生写“你恢复自旧版本”。 */
export function formatVersionRowActor(
  input: { readonly changedBy: CustomAgentChangeActor; readonly restored: boolean },
  message: CustomAgentMessageResolver,
): string {
  const actor = formatCustomAgentActorName(input.changedBy, { message });
  if (!input.restored) return actor;
  return tightenCjkAttributionSpacing(message('customAgents.history.restoredBy', { actor }));
}

function resolveReadonlyModelLabel(
  definition: CustomAgentDefinition,
  options: {
    readonly knownModelNames: ReadonlyMap<string, string>;
    readonly catalogModels: readonly CustomAgentCatalogModelSummary[];
    readonly message: CustomAgentMessageResolver;
  },
): string {
  if (definition.model.kind === 'inherit') {
    return options.message('customAgents.editor.modelFollow');
  }
  const id = definition.model.modelConfigId;
  const activeName = options.knownModelNames.get(id);
  if (activeName) return activeName;
  const catalogName = options.catalogModels.find(model => model.id === id)?.display_name;
  if (catalogName) return options.message('customAgents.editor.modelUnavailable', { name: catalogName });
  return options.message('customAgents.editor.modelUnknownUnavailable');
}

function resolveReadonlyPermissionLabel(
  permissionCap: CustomAgentDefinition['permissionCap'],
  message: CustomAgentMessageResolver,
): string {
  if (permissionCap === 'standard') return message('customAgents.editor.permissionStandard');
  if (permissionCap === 'read_only') return message('customAgents.editor.permissionReadOnly');
  return message('customAgents.editor.permissionFollow');
}

function resolveReadonlySkillsLabel(
  skills: CustomAgentDefinition['skills'],
  options: {
    readonly availableSkillNames: ReadonlySet<string> | null;
    readonly message: CustomAgentMessageResolver;
  },
): string {
  if (skills.mode === 'all') return options.message('customAgents.editor.skillsAll');
  if (skills.mode === 'none') return options.message('customAgents.editor.skillsNone');
  const separator = options.message('customAgents.projectSeparator');
  return skills.names
    .map(name => (
      options.availableSkillNames && !options.availableSkillNames.has(name)
        ? options.message('customAgents.editor.skillUninstalled', { name })
        : name
    ))
    .join(separator);
}

function resolveReadonlyProjectsLabel(
  projectIds: readonly string[],
  options: {
    readonly projectNamesById: ReadonlyMap<string, string>;
    readonly message: CustomAgentMessageResolver;
  },
): string {
  if (projectIds.length === 0) return options.message('customAgents.allProjects');
  const names = projectIds
    .map(id => options.projectNamesById.get(id))
    .filter((name): name is string => Boolean(name));
  if (names.length === 0) return options.message('customAgents.history.deletedProjects');
  return names.join(options.message('customAgents.projectSeparator'));
}

/** 把历史版本定义里的右侧设置投影成只读展示行，标签叫法与编辑表单完全一致。 */
export function buildVersionSettingsRows(
  definition: CustomAgentDefinition,
  options: {
    readonly knownModelNames: ReadonlyMap<string, string>;
    readonly catalogModels: readonly CustomAgentCatalogModelSummary[];
    readonly availableSkillNames: ReadonlySet<string> | null;
    readonly projectNamesById: ReadonlyMap<string, string>;
    readonly message: CustomAgentMessageResolver;
  },
): readonly VersionSettingRow[] {
  const { message } = options;
  return [
    {
      key: 'model',
      label: message('customAgents.editor.model'),
      value: resolveReadonlyModelLabel(definition, options),
    },
    {
      key: 'permission',
      label: message('customAgents.editor.permission'),
      value: resolveReadonlyPermissionLabel(definition.permissionCap, message),
    },
    {
      key: 'skills',
      label: message('customAgents.editor.skills'),
      value: resolveReadonlySkillsLabel(definition.skills, options),
    },
    {
      key: 'projects',
      label: message('customAgents.editor.projects'),
      value: resolveReadonlyProjectsLabel(definition.projectIds, options),
    },
    {
      key: 'invocable',
      label: message('customAgents.editor.invocable'),
      value: definition.invocable
        ? message('customAgents.history.switchOn')
        : message('customAgents.history.switchOff'),
    },
    {
      key: 'canDelegate',
      label: message('customAgents.editor.canDelegate'),
      value: definition.canDelegate
        ? message('customAgents.history.switchOn')
        : message('customAgents.history.switchOff'),
    },
  ];
}

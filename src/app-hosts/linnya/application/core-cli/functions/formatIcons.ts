import { AGENT_ICON_GROUPS } from '@app/schemas/agent-icons';

export function formatBuiltinIconList(json: boolean): string {
  if (json) return `${JSON.stringify(AGENT_ICON_GROUPS)}\n`;
  return `${AGENT_ICON_GROUPS.map(group => [
    `${group.id} ${group.title}`,
    ...group.icons.map(icon => `  ${icon.id} ${icon.title}`),
  ].join('\n')).join('\n')}\n`;
}

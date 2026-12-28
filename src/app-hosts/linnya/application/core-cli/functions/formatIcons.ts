import { AGENT_ICON_GROUPS, AGENT_PORTRAITS } from '@app/schemas/agent-icons';

export function formatBuiltinIconList(json: boolean): string {
  if (json) return `${JSON.stringify({ builtin: AGENT_ICON_GROUPS, portrait: AGENT_PORTRAITS })}\n`;
  return `${[
    '--icon builtin:<id>',
    ...AGENT_ICON_GROUPS.flatMap(group => [
      `${group.id} ${group.title}`,
      ...group.icons.map(icon => `  ${icon.id} ${icon.title}`),
    ]),
    '',
    '--icon portrait:<id>[:<background color>]',
    ...AGENT_PORTRAITS.map(portrait => `  ${portrait.id} ${portrait.title}  ${portrait.look}`),
  ].join('\n')}\n`;
}

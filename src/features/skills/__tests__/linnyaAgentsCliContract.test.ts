import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseAgentsCommand } from '../../../app-hosts/linnya/application/core-cli/functions/parseAgentsCommand';
import { parseIconsCommand } from '../../../app-hosts/linnya/application/core-cli/functions/parseIconsCommand';

const agentsSkill = readFileSync(
  fileURLToPath(new URL('../builtin/skills/linnya-agents/SKILL.md', import.meta.url)),
  'utf8',
);
const iconSkill = readFileSync(
  fileURLToPath(new URL('../builtin/skills/linnya-icon/SKILL.md', import.meta.url)),
  'utf8',
);

function bashCommandLines(skill: string): string[] {
  return [...skill.matchAll(/```bash\n([\s\S]*?)```/gu)]
    .flatMap(block => block[1].split('\n'))
    .map(line => line.trim())
    .filter(line => line.startsWith('linnya '));
}

interface SkillCliCommand {
  readonly line: string;
  readonly command: 'agents' | 'icons';
  readonly argv: readonly string[];
}

const commands: SkillCliCommand[] = [...bashCommandLines(agentsSkill), ...bashCommandLines(iconSkill)]
  .map(line => {
    const match = /^linnya\s+(agents|icons)(?:\s+(.*))?$/u.exec(line);
    const command = match?.[1];
    if (!match || (command !== 'agents' && command !== 'icons')) {
      throw new Error(`Unexpected bash command: ${line}`);
    }
    return {
      line,
      command,
      argv: match[2] ? match[2].trim().split(/\s+/u) : [],
    };
  });

const PARSERS = {
  agents: parseAgentsCommand,
  icons: parseIconsCommand,
};

function parseCommand(command: SkillCliCommand['command'], argv: readonly string[]): unknown {
  return command === 'agents' ? PARSERS.agents(argv) : PARSERS.icons(argv);
}

describe('linnya-agents and linnya-icon Skill CLI examples', () => {
  it('cover the agents and icons commands taught by both Skills', () => {
    const agentsSubcommands = new Set(commands
      .filter(item => item.command === 'agents')
      .map(item => item.argv[0]));
    const iconsSubcommands = new Set(commands
      .filter(item => item.command === 'icons')
      .map(item => item.argv[0]));
    expect(agentsSubcommands).toEqual(new Set(['list', 'show', 'create', 'update']));
    expect(iconsSubcommands).toEqual(new Set(['add', 'preview']));
  });

  it.each(commands)('$line', ({ command, argv }) => {
    expect(() => parseCommand(command, argv)).not.toThrow();
  });
});

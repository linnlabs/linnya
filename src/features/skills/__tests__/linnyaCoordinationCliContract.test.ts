import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseConversationsCommand } from '../../../app-hosts/linnya/application/core-cli/functions/parseConversationsCommand';
import { parseDecisionsCommand } from '../../../app-hosts/linnya/application/core-cli/functions/parseDecisionsCommand';
import { parseDelegationsCommand } from '../../../app-hosts/linnya/application/core-cli/functions/parseDelegationsCommand';
import { parseProgressCommand } from '../../../app-hosts/linnya/application/core-cli/functions/parseProgressCommand';

/**
 * 内置 Skill `linnya-coordination` 里的每条命令示例都要被真实 CLI 解析器接受，
 * 避免 CLI 改了参数而主控还在照旧写法派活。只解析参数，不碰数据库。
 */
const skill = readFileSync(
  fileURLToPath(new URL('../builtin/skills/linnya-coordination/SKILL.md', import.meta.url)),
  'utf8',
);

const PARSERS: Record<string, (argv: string[]) => unknown> = {
  conversations: parseConversationsCommand,
  decisions: parseDecisionsCommand,
  delegations: parseDelegationsCommand,
  progress: parseProgressCommand,
};

/** 示例里不用引号，`<派活编号>` 这类占位按一个参数处理。 */
const commands = [...skill.matchAll(/```bash\n([\s\S]*?)```/gu)]
  .flatMap(block => block[1].split('\n'))
  .filter(line => line.startsWith('linnya '))
  .map(line => ({ line, argv: line.trim().split(/\s+/u).slice(1) }));

describe('linnya-coordination Skill 的 CLI 示例', () => {
  it('覆盖主控要用到的四类命令', () => {
    expect(new Set(commands.map(item => item.argv[0]))).toEqual(new Set(Object.keys(PARSERS)));
  });

  it.each(commands)('$line', ({ argv: [command, ...args] }) => {
    expect(() => PARSERS[command](args)).not.toThrow();
  });
});

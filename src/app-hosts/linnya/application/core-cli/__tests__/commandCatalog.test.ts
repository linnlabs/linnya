import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it } from 'vitest';
import { formatSharedCommandHelp } from '@app/schemas/linnya-command-usage';
import {
  describeLinnyaCommandElsewhere,
  formatLinnyaCommandOverview,
  isSharedLinnyaCommand,
  LINNYA_COMMANDS,
} from '@app/schemas/linnya-commands';
import { createNodePhysicalFileReader } from '../../../adapters/file-read';
import { createVisionForegroundMask } from '../../../adapters/foreground-mask';
import { getCustomAgentsSchemaProviders } from 'src/domains/custom-agents';
import { createUserCustomizations } from '../../user-customizations';
import { createCoreCli } from '../orchestration/createCoreCli';

const db = new Database(':memory:');
afterAll(() => db.close());
const activity = {
  runs: { readCandidates: async () => { throw new Error('unused'); } },
  approvals: { readControlPending: () => { throw new Error('unused'); } },
};
db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL)');
for (const provider of getCustomAgentsSchemaProviders()) {
  for (const statement of provider.getSchema()) db.exec(statement);
}
const customizations = createUserCustomizations(db, {
  publishCustomAgentsChanged() {},
});

it('随包插件的名字不和内建命令重名，否则内建命令会挡住它', () => {
  const plugins = readdirSync('packages/plugins').filter(name => existsSync(join('packages/plugins', name, 'plugin.json')));
  expect(plugins).toContain('base');
  expect(LINNYA_COMMANDS.map(entry => entry.name).filter(name => plugins.includes(name))).toEqual([]);
});

/** 命令目录与实际分发要一致：目录写了却没实现，或实现了却没登记，帮助就会骗人。对外部终端来说它还是准入。 */
describe.each(['agent_shell', 'terminal'] as const)('linnya 命令目录（%s）', environment => {
  const cli = createCoreCli(db, 4000, createNodePhysicalFileReader(), createVisionForegroundMask(), activity, {
    environment, readUserCustomizations: () => customizations, listPluginCommands: () => ['base', 'slides'],
  });
  const answer = (...argv: string[]) => {
    const preparation = cli.prepare({ argv, invocationId: 'test', conversationRoot: '/tmp/none' });
    if (preparation.status !== 'completed') throw new Error(`Expected an immediate answer for ${argv.join(' ')}`);
    return preparation.result;
  };

  it('总帮助是两边共用的那份一览，并说明每条命令自己有帮助', () => {
    const help = answer('--help');
    expect(help).toEqual({
      exitCode: 0, stderr: '',
      stdout: `${formatLinnyaCommandOverview(environment, ['base', 'slides'])}\n\nEach command explains itself: linnya <command> --help\n`,
    });
    for (const argv of [[], ['help'], ['-h']]) expect(answer(...argv)).toEqual(help);
  });

  it('这里能用的命令都有实现和自己的用法，--help 写在哪里都行', () => {
    const here = LINNYA_COMMANDS.filter(entry => entry.environment === 'both' || (environment === 'agent_shell' && entry.environment === 'agent_shell'));
    expect(here.length).toBeGreaterThan(5);
    for (const { name } of here) {
      const help = answer(name, '--help');
      expect(help, name).toMatchObject({ exitCode: 0, stderr: '', stdout: expect.stringContaining(`linnya ${name}`) });
      expect(answer(name, 'anything', '--help', '--more'), name).toEqual(help);
      // 终端没连上 App 时自己打印这段文字，与 Host 给出的一字不差。
      if (isSharedLinnyaCommand(name)) expect(help.stdout).toBe(`${formatSharedCommandHelp(name, environment)}\n`);
    }
  });

  it('只在另一边可用的命令只说明去处，不执行也不倒出整份用法', () => {
    const elsewhere = LINNYA_COMMANDS.filter(entry => entry.environment === (environment === 'terminal' ? 'agent_shell' : 'terminal'));
    expect(elsewhere.length).toBeGreaterThan(0);
    for (const entry of elsewhere) {
      expect(answer(entry.name, 'anything'), entry.name).toEqual({ exitCode: 2, stdout: '', stderr: `${describeLinnyaCommandElsewhere(entry)}\n` });
    }
  });

  it('认不出的名字说明怎么查命令，并列出已启用的插件', () => {
    expect(answer('canvas', 'read')).toEqual({
      exitCode: 2, stdout: '',
      stderr: 'Unknown command "canvas". Run linnya --help to see the commands. '
        + 'If it is a plugin, it is not installed, not turned on, or waiting for Linnya to restart after an update. Plugins ready now: base, slides.\n',
    });
  });
});

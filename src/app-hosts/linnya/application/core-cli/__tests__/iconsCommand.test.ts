import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { BackendPluginCliResult } from '@linnya/plugin-host-contract/backend';
import { createNodePhysicalFileReader } from '../../../adapters/file-read';
import { createVisionForegroundMask } from '../../../adapters/foreground-mask';
import { getCustomAgentsSchemaProviders } from 'src/domains/custom-agents';
import { createUserCustomizations } from '../../user-customizations';
import { createCoreCli } from '../orchestration/createCoreCli';

const activity = {
  runs: { readCandidates: async () => { throw new Error('unused'); } },
  approvals: { readControlPending: () => { throw new Error('unused'); } },
};

function createCli(): { db: Database.Database; cli: ReturnType<typeof createCoreCli> } {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL)');
  for (const provider of getCustomAgentsSchemaProviders()) {
    for (const statement of provider.getSchema()) db.exec(statement);
  }
  const customizations = createUserCustomizations(db, { publishCustomAgentsChanged() {} });
  const cli = createCoreCli(
    db, 4000, createNodePhysicalFileReader(), createVisionForegroundMask(), activity,
    { environment: 'agent_shell', readUserCustomizations: () => customizations },
  );
  return { db, cli };
}

async function run(
  cli: ReturnType<typeof createCoreCli>,
  argv: readonly string[],
): Promise<BackendPluginCliResult & { access?: unknown }> {
  const preparation = await cli.prepare({ argv: ['icons', ...argv], invocationId: 'test', conversationRoot: '/tmp' });
  if (preparation.status === 'requires_file') throw new Error('Unexpected file request');
  if (preparation.status === 'completed') return preparation.result;
  const result = await preparation.plan.execute({ hostContext: null, signal: new AbortController().signal });
  return { ...result, access: preparation.plan.access };
}

describe('linnya icons list', () => {
  it('lists built-in agent icons by group and portraits with descriptions, without reading internal data', async () => {
    const { db, cli } = createCli();
    try {
      const text = await run(cli, ['list']);
      expect(text).toMatchObject({ exitCode: 0, stderr: '', access: expect.objectContaining({
        internalDataAccess: 'none', conversationFiles: 'none',
      }) });
      expect(text.stdout).toContain('work');
      expect(text.stdout).toContain('briefcase');
      expect(text.stdout).toContain('公文包');
      expect(text.stdout).toContain('person-chef');
      expect(text.stdout).toContain('厨师');
      expect(text.stdout).toMatch(/zhouyou 周游 {2}\S+/u);

      const json = await run(cli, ['list', '--json']);
      expect(json.exitCode).toBe(0);
      const { builtin: groups, portrait: portraits } = JSON.parse(json.stdout) as {
        builtin: Array<{ id: string; title: string; icons: Array<{ id: string; title: string }> }>;
        portrait: Array<{ id: string; title: string; look: string }>;
      };
      expect(portraits.find(portrait => portrait.id === 'zhouyou')).toMatchObject({ title: '周游', look: expect.any(String) });
      expect(groups.find(group => group.id === 'work')?.icons).toContainEqual({ id: 'briefcase', title: '公文包', titleEn: 'Briefcase' });
      expect(groups.find(group => group.id === 'people')?.icons).toContainEqual({ id: 'person-chef', title: '厨师', titleEn: 'Chef' });
    } finally {
      db.close();
    }
  });

  it('treats removed subcommands and unknown options as usage errors with help', async () => {
    const { db, cli } = createCli();
    try {
      for (const argv of [
        ['add', 'a.svg'], ['rename', 'id', '--name', 'x'], ['preview', 'a.svg'], ['list', '--builtin'],
        ['save', 'a.svg'], ['remove', 'id'], ['list', 'extra'], ['unknown'],
      ]) {
        const result = await run(cli, argv);
        expect(result, argv.join(' ')).toMatchObject({ exitCode: 2, stdout: '' });
        expect(result.stderr, argv.join(' ')).toContain('linnya icons list [--json]');
      }

      const help = await run(cli, ['--help']);
      expect(help).toMatchObject({ exitCode: 0, stderr: '' });
      expect(help.stdout).toContain('linnya icons list [--json]');
      const fullHelp = await cli.prepare({ argv: ['--help'], invocationId: 'test', conversationRoot: '/tmp' });
      expect(fullHelp.status === 'completed' && fullHelp.result.stdout).toContain('icons');
    } finally {
      db.close();
    }
  });
});

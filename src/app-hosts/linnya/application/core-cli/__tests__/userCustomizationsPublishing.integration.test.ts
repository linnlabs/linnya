import Database from 'better-sqlite3';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackendPluginCliResult } from '@linnya/plugin-host-contract/backend';
import { getCustomAgentsSchemaProviders } from 'src/domains/custom-agents';
import { getIconLibrarySchemaProviders } from 'src/domains/icon-library';
import { clearPluginRuntimeStateForTests, setPluginRuntimeStateForTests } from 'src/app-hosts/linnya/plugin-registry/pluginRuntimeState';
import { createNodePhysicalFileReader } from '../../../adapters/file-read';
import { createVisionForegroundMask } from '../../../adapters/foreground-mask';
import { createUserCustomizations } from '../../user-customizations';
import { createCoreCli } from '../orchestration/createCoreCli';

const roots: string[] = [];
const databases: Database.Database[] = [];
let db: Database.Database;
let root: string;
let cli: ReturnType<typeof createCoreCli>;
let customAgentPublishes = 0;
let iconLibraryPublishes = 0;

const activity = {
  runs: { readCandidates: async () => { throw new Error('unused'); } },
  approvals: { readControlPending: () => { throw new Error('unused'); } },
};

const svg = (color: string) => (
  `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="${color}"/></svg>`
);

async function run(argv: readonly string[]): Promise<BackendPluginCliResult> {
  const preparation = cli.prepare({ argv, invocationId: 'test', conversationRoot: root });
  if (preparation.status === 'completed') return preparation.result;
  return await preparation.plan.execute({
    hostContext: null,
    signal: new AbortController().signal,
    conversationId: 'conv-1',
    agentRunId: 'run-default',
    projectId: 'p1',
  });
}

beforeEach(async () => {
  customAgentPublishes = 0;
  iconLibraryPublishes = 0;
  setPluginRuntimeStateForTests({ installedPluginIds: ['platform'], enabledPluginIds: ['platform'] });
  db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  databases.push(db);
  db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL)');
  db.exec(`CREATE TABLE runs (
    id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, parent_run_id TEXT,
    agent_spec_id TEXT, metadata_json TEXT
  )`);
  db.prepare('INSERT INTO projects (id, name) VALUES (?, ?)').run('p1', 'Project One');
  for (const provider of [...getCustomAgentsSchemaProviders(), ...getIconLibrarySchemaProviders()]) {
    for (const statement of provider.getSchema()) db.exec(statement);
  }
  db.prepare(`INSERT INTO runs (id, conversation_id, parent_run_id, agent_spec_id, metadata_json)
    VALUES (?, ?, ?, ?, ?)`).run('run-default', 'conv-1', null, 'default', null);
  const customizations = createUserCustomizations(db, {
    publishCustomAgentsChanged: () => { customAgentPublishes += 1; },
    publishIconLibraryChanged: () => { iconLibraryPublishes += 1; },
  });
  cli = createCoreCli(
    db, 8000, createNodePhysicalFileReader(), createVisionForegroundMask(), activity,
    undefined, undefined, () => customizations,
  );
  root = await mkdtemp(path.join(os.tmpdir(), 'linnya-customizations-'));
  roots.push(root);
});

afterEach(async () => {
  vi.restoreAllMocks();
  clearPluginRuntimeStateForTests();
  for (const database of databases.splice(0)) database.close();
  for (const directory of roots.splice(0)) await rm(directory, { recursive: true, force: true });
});

describe('linnya icons and linnya agents publish changes to the app', () => {
  it('publishes icon changes only for actual writes and never for failed or preview commands', async () => {
    await writeFile(path.join(root, 'one.svg'), svg('#111111'));
    await writeFile(path.join(root, 'two.svg'), svg('#222222'));
    await writeFile(path.join(root, 'bad.txt'), 'not an icon');

    const added = await run(['icons', 'add', 'one.svg']);
    expect(added).toMatchObject({ exitCode: 0, stderr: '' });
    expect(iconLibraryPublishes).toBe(1);
    const id = added.stdout.split(' ')[0] ?? '';

    await run(['icons', 'add', 'one.svg']);
    expect(iconLibraryPublishes).toBe(1);
    await run(['icons', 'add', 'bad.txt']);
    expect(iconLibraryPublishes).toBe(1);

    await run(['icons', 'rename', id, '--name', 'Renamed']);
    expect(iconLibraryPublishes).toBe(2);
    await run(['icons', 'rename', id, '--name', 'Renamed']);
    expect(iconLibraryPublishes).toBe(2);
    await run(['icons', 'rename', 'missing', '--name', 'Nope']);
    expect(iconLibraryPublishes).toBe(2);

    const preview = await run(['icons', 'preview', 'one.svg', 'two.svg']);
    expect(preview).toMatchObject({ exitCode: 0, stderr: '' });
    expect(iconLibraryPublishes).toBe(2);
    expect(customAgentPublishes).toBe(0);
  });

  it('publishes agent changes only for actual writes and never for failed or unchanged updates', async () => {
    await writeFile(path.join(root, 'prompt.md'), 'Original prompt');

    const created = await run([
      'agents', 'create', '--name', 'Shared Agent',
      '--description', 'Publishes runtime changes.', '--prompt-file', 'prompt.md',
    ]);
    expect(created).toMatchObject({ exitCode: 0, stderr: '' });
    expect(customAgentPublishes).toBe(1);
    const id = String((JSON.parse(created.stdout) as { id: string }).id);

    await run(['agents', 'update', id, '--description', 'Publishes runtime changes.']);
    expect(customAgentPublishes).toBe(1);

    await run(['agents', 'update', id, '--description', 'Changed description.']);
    expect(customAgentPublishes).toBe(2);

    await run(['agents', 'update', id, '--version', '1', '--description', 'Stale.']);
    expect(customAgentPublishes).toBe(2);

    await run([
      'agents', 'create', '--name', 'shared agent',
      '--description', 'Duplicate.', '--prompt-file', 'prompt.md',
    ]);
    expect(customAgentPublishes).toBe(2);
    expect(iconLibraryPublishes).toBe(0);
  });
});

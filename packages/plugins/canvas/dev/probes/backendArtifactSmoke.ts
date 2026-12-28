import assert from 'node:assert/strict';
import { access, readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import Database from 'better-sqlite3';
import { loadBackendPluginsFromDisk } from '../../../../../src/electron-main/plugins/loader/diskPluginLoader';

async function run() {
  const suppliedRoot = process.argv[2]; if (!suppliedRoot) throw new Error('Isolated artifact root required');
  const artifactRoot = await realpath(suppliedRoot);
  const app: { version: string } = JSON.parse(await readFile(path.resolve('package.json'), 'utf8'));
  const loaded = loadBackendPluginsFromDisk({ directPluginDirs: [artifactRoot], appVersion: app.version });
  assert.equal(loaded.length, 1);
  const contribution = loaded[0].contribution;
  assert.deepEqual(contribution.skillResourceRoots, [path.join(artifactRoot, 'resources/skills')]);
  await access(path.join(contribution.skillResourceRoots[0], 'canvas/SKILL.md'));
  const worker = contribution.hiddenWorkers?.[0]; assert(worker);
  assert.equal(worker.workerHtmlPath, path.join(artifactRoot, 'dist/render-worker/worker.html'));
  assert.equal(worker.preloadPath, path.join(artifactRoot, 'dist/backend/render-worker-preload.cjs'));
  await access(worker.workerHtmlPath); await access(worker.preloadPath);
  assert.deepEqual(contribution.pluginMigrations?.map(migration => migration.version), [1]);
  console.log('[canvas-artifact] disk mode discovers isolated skills, worker and migrations');

  // 另一个进程已对账两份入口，这里从冷启动验证真实登记流程，以及第一次调用能独立解析 SDK。
  const requireFromPlugin = createRequire(path.join(artifactRoot, 'plugin.json'));
  const entry = loaded[0].manifest.entry.backend;
  assert(entry);
  const fullPath = requireFromPlugin.resolve(entry);
  const { ipc, pluginCli, runtimeEffects } = contribution;
  assert(ipc && pluginCli && runtimeEffects);
  const db = new Database(':memory:');
  try {
    const manager = { getServices: () => ({ databaseService: { getDb: () => db } }) };
    const channels = new Set<string>();
    ipc.register(manager, (_owner, channel) => channels.add(channel));
    assert.deepEqual(channels, new Set(ipc.channels));
    for (const effect of runtimeEffects) await effect.activate();
    assert.equal(requireFromPlugin.cache[fullPath], undefined, 'registration loaded the full backend');
    const input = { argv: ['--help'], invocationId: 'smoke', conversationRoot: artifactRoot };
    const start = performance.now();
    const help = pluginCli.prepare(input);
    const elapsed = performance.now() - start;
    assert.equal(help.status, 'completed');
    assert.equal(help.result.exitCode, 0);
    assert.match(help.result.stdout, /^linnya canvas apply .*--ops-file\b/mu);
    assert(requireFromPlugin.cache[fullPath]);
    assert.deepEqual(pluginCli.prepare(input), help);
    console.log(`[canvas-artifact] first CLI call including IPC and activation: ${elapsed.toFixed(2)} ms`);
  } finally {
    for (const effect of runtimeEffects) await effect.deactivate('host-shutdown');
    db.close();
  }
}
void run().catch(error => { console.error(error); process.exitCode = 1; });

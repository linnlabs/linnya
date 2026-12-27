import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync, backup } from 'node:sqlite';
import { CLI, cli, createToolCheckpoint, runLinnya } from './toolCheckpoint.fixture.mjs';
import { acceptance } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';

process.env.LINNYA_PLUGIN_RENDERER_BUNDLE = 'disk';
const file = 'scripts/e2e/bundled-plugins/fixed-read-run-isolation.acceptance.mjs';
const evidence = createEvidence('fixed-read-run-isolation', { files: [file, 'scripts/e2e/bundled-plugins/toolCheckpoint.fixture.mjs'] });
const test = acceptance(`fixed-read-run-isolation-${process.pid}`, { evidence });
const temporary = mkdtempSync(join(tmpdir(), 'linnya-fixed-read-'));
const body = 'Plain Markdown for the fixed read isolation probe.';
const note = 'fixed-read-isolation.md';
const pluginId = process.argv.find(arg => arg.startsWith('--plugin='))?.slice(9) ?? 'canvas';
const uninstall = process.argv.includes('--uninstall');
const coldOnly = process.argv.includes('--cold-only');
let up;
let projectId;
let inode;
let headless;
let failed;

let checkpoint;
const pluginHelp = () => runLinnya(up.connectionFile, [pluginId, '--help']);
// 帮助不开始运行。留断点要一条进入插件并且做成的命令：没做成的不写工具结果，夹具拦不到。
const board = 'workspace:/checkpoint.canvas';
const enteringCommand = {
  canvas: ['canvas', 'check', board],
  slides: ['slides', 'fonts', 'list', '--script', 'latin', '--target', 'local', '--limit', '1'],
}[pluginId];
assert.ok(enteringCommand, 'Choose canvas or slides');

function installedArtifact() {
  const root = join(up.root, 'plugins', pluginId);
  const pointer = readFileSync(join(root, 'active.json'));
  const { version } = JSON.parse(pointer);
  const checksums = readFileSync(join(root, version, 'SHA512SUMS'));
  return { version, digest: createHash('sha256').update(pointer).update(checksums).digest('hex') };
}

async function toggle(enabled) {
  const response = (await test.run('eval', `window.electronAPI.plugins.setEnabled(${JSON.stringify(pluginId)}, ${enabled})`)).value;
  assert.equal(response.success, true, JSON.stringify(response));
  assert.equal(checkpoint.database(db => Boolean(db.prepare(
    'SELECT 1 FROM enabled_plugins WHERE plugin_id=?'
  ).get(pluginId))), enabled);
  const contribution = await pluginHelp();
  assert.equal(contribution.code === 0, enabled, JSON.stringify(contribution));
  if (!enabled) assert.match(contribution.stderr, /not installed, not turned on/);
  return { enabled, contribution };
}

async function clickStoreRemoval(id) {
  const listing = (await test.run('eval', 'window.electronAPI.plugins.list()')).value;
  const plugin = listing.data.find(item => item.meta.id === id);
  assert.equal(plugin?.state, 'enabled');
  async function click(role, name, within) {
    const { entries } = await test.run('snapshot', '--json', '--role', role, '--within', within);
    const matches = entries.filter(entry => entry.name === name);
    assert.equal(matches.length, 1, JSON.stringify(entries));
    await test.run('click', matches[0].ref);
  }
  const sidebar = (await test.run('snapshot', '--json', '--role', 'button', '--within', 'aside')).entries;
  const back = sidebar.find(entry => entry.name === '返回');
  if (back) await test.run('click', back.ref);
  await click('button', '插件', 'aside');
  await test.run('wait', '--text', plugin.meta.name);
  await click('heading', plugin.meta.name, 'main');
  await test.run('wait', '--text', '版本更新');
  await click('button', '卸载', 'main');
  await test.run('wait', '--selector', '.modal-overlay--alert');
  await click('button', '卸载', '.modal-overlay--alert');
  await test.run('wait', '--expr', `(async () => (await window.electronAPI.plugins.list()).data.some(item => item.meta.id === ${JSON.stringify(id)} && item.state === 'missing'))()`);
}

async function startHeadless() {
  const dev = join(temporary, 'runtime-host');
  for (const directory of ['dist', 'extraResources', 'src/features/skills/builtin/skills', 'src/domains/model-catalog/features/default-catalog/assets', 'packages/parser-wasm/pkg-node']) {
    const destination = join(dev, directory);
    mkdirSync(dirname(destination), { recursive: true });
    symlinkSync(resolve(directory), destination, 'junction');
  }
  const connectionFile = join(temporary, 'headless-connection.json');
  const workspace = join(up.root, 'workspace');
  assert.ok(existsSync(join(workspace, 'workspace/workspace.sqlite')));
  const child = spawn(process.execPath, [CLI, 'runtime', 'start', '--workspace', workspace], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'development',
      LINNYA_CLI_CONNECTION_FILE: connectionFile,
      LINNYA_CLI_RUNTIME_MODULE: resolve('dist/main/linnya-cli-runtime.cjs'),
      LINNYA_CLI_DEVELOPMENT_ROOT: dev,
      LINNYA_PLUGIN_ROOT: join(up.root, 'plugins'),
      // 无头主机不像桌面端那样自己找随包目录；没有它，随包插件的命令行会因来源不可信被拒绝。
      LINNYA_BUNDLED_PLUGIN_ROOT: resolve('extraResources/plugins'),
      LINNYA_PLUGIN_BACKEND_LOADING: 'disk',
      LINNYA_PLUGIN_BACKEND_DIRECT_DIRS: '',
      LINNYA_PLUGIN_DIRECT_DIRS: '',
    },
  });
  const closed = once(child, 'close');
  headless = { child, closed, connectionFile };
  let errorLog = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { errorLog = (errorLog + chunk).slice(-12_000); });
  const lines = createInterface({ input: child.stdout });
  try {
    const [line] = await once(lines, 'line', { signal: AbortSignal.timeout(35_000) });
    assert.equal(JSON.parse(line).runtime.database_ready, true);
  } catch (error) {
    throw new Error(`Headless Runtime did not become ready: ${errorLog}`, { cause: error });
  } finally {
    lines.close();
  }
  return connectionFile;
}

async function stopHeadless() {
  if (!headless) return;
  const { child, closed, connectionFile } = headless;
  headless = undefined;
  child.kill('SIGTERM');
  const [code] = await closed;
  assert.equal(code, 0);
  assert.equal(existsSync(connectionFile), false);
}

try {
  up = await test.run('up', '--mode', 'bundled');
  ({ projectId } = await test.run('fixture', 'project-overview'));
  checkpoint = createToolCheckpoint(up, projectId);
  const { database, toolCall, pluginCommand, status, startAtInterruptedResult, resume } = checkpoint;
  const written = await cli(up.connectionFile, toolCall('write_file', {
    locator: `workspace:/${note}`, content: body,
  }));
  assert.equal(written.code, 0, JSON.stringify(written.value));
  if (pluginId === 'canvas') {
    const created = await cli(up.connectionFile, toolCall('write_file', { locator: board, content: '' }));
    assert.equal(created.code, 0, JSON.stringify(created.value));
  }
  const node = database(db => db.prepare("SELECT id FROM workspace_nodes WHERE name=? AND project_id=? AND type='document'")
    .get(note, projectId));
  inode = `workspace:${node.id}`;
  const artifact = installedArtifact();
  const readArgs = { inode };

  if (!coldOnly && !uninstall) {
    await toggle(false);
    const paused = await startAtInterruptedResult(toolCall('read_file', readArgs));
    await evidence.check(`桌面切换 ${pluginId} 时原 Markdown 只读运行保持可继续`, async () => {
      const enabled = await toggle(true);
      const after = await status(up.connectionFile, paused);
      assert.deepEqual(after, paused, '切换无关插件后原断点仍属于原执行');
      const dependent = await startAtInterruptedResult(pluginCommand(enteringCommand));
      const disabled = await toggle(false);
      const cancelled = await status(up.connectionFile, dependent);
      assert.equal(cancelled.status, 'cancelled');
      assert.ok(cancelled.error.message.includes(pluginId), cancelled.error.message);
      assert.deepEqual(await status(up.connectionFile, paused), paused);
      const reenabled = await toggle(true);
      assert.deepEqual(await status(up.connectionFile, paused), paused);
      assert.deepEqual(installedArtifact(), artifact);
      const resumed = await resume(up.connectionFile, paused, body);
      await test.run('open', node.id);
      await test.run('wait', '--expr', `document.body.innerText.includes(${JSON.stringify(body)})`);
      await test.run('shot');
      evidence.json('hot-switch', { projectId, inode, artifact, enabled, disabled, reenabled, cancelled, resumed });
    });
  }

  const paused = await startAtInterruptedResult(toolCall('read_file', readArgs));
  const broad = await startAtInterruptedResult(toolCall('read_file', { locator: `workspace:/${note}` }));
  if (uninstall) {
    await evidence.check(`卸载 ${pluginId} 保留无关原读取并撤回相关调用`, async () => {
      const dependent = await startAtInterruptedResult(pluginCommand(enteringCommand));
      await clickStoreRemoval(pluginId);
      assert.deepEqual(await status(up.connectionFile, paused), paused);
      assert.equal((await status(up.connectionFile, dependent)).status, 'cancelled');
      const late = await pluginHelp();
      assert.notEqual(late.code, 0, JSON.stringify(late));
      assert.equal(existsSync(join(up.root, 'plugins', pluginId, 'active.json')), false);
      await test.run('shot');
      evidence.json('removed', { pluginId, artifact, paused, dependent, late });
    });
  }
  await test.run('stop');
  assert.equal(existsSync(up.connectionFile), false);
  // 冷切换只改启用记录，避免热切换与恢复检查同时成为被测变量。
  if (!uninstall) database(db => {
    assert.equal(db.prepare("DELETE FROM enabled_plugins WHERE plugin_id=?").run(pluginId).changes, 1);
  }, false);
  const snapshot = join(temporary, 'same-checkpoint.sqlite');
  const source = new DatabaseSync(up.workspaceDb, { readOnly: true });
  try { await backup(source, snapshot); }
  finally { source.close(); }
  async function checkCold(connectionFile, platform) {
    const prior = await status(connectionFile, paused);
    assert.equal(prior.status, 'paused');
    assert.equal(prior.execution_id, paused.execution_id);
    const resumed = await resume(connectionFile, paused, body);
    const rejected = await cli(connectionFile, ['resume', broad.conversation_id, '--run', broad.run_id]);
    assert.notEqual(rejected.code, 0, JSON.stringify(rejected.value));
    if (uninstall) {
      assert.equal((await status(connectionFile, broad)).status, 'cancelled');
    } else {
      assert.ok(JSON.stringify(rejected.value).includes(`Run plugin unavailable: ${pluginId}`), JSON.stringify(rejected.value));
      assert.equal((await status(connectionFile, broad)).execution_id, broad.execution_id);
      assert.equal((await status(connectionFile, broad)).status, 'paused');
      assert.deepEqual(installedArtifact(), artifact);
    }
    evidence.json(platform, { projectId, inode, artifact, resumed, broad, rejected: rejected.value });
  }
  await evidence.check('桌面重开后原固定只读运行可继续且原宽范围描述仍受约束', async () => {
    up = await test.run('up', '--mode', 'bundled', '--no-build');
    await checkCold(up.connectionFile, 'cold-desktop');
  });
  await test.run('stop');
  assert.equal(existsSync(up.connectionFile), false);
  database(db => db.exec('PRAGMA journal_mode = DELETE'), false);
  copyFileSync(snapshot, up.workspaceDb);
  await evidence.check('无头 CLI 从同一冷启动断点继续原固定调用', async () => {
    const connectionFile = await startHeadless();
    await checkCold(connectionFile, 'cold-headless');
    await stopHeadless();
  });
  if (uninstall) await evidence.check(`重装同版 ${pluginId} 后新命令可用且无关原读取可继续`, async () => {
    up = await test.run('up', '--mode', 'bundled', '--no-build');
    const pending = await startAtInterruptedResult(toolCall('read_file', readArgs));
    const result = (await test.run('eval', `window.electronAPI.plugins.installBundled(${JSON.stringify(pluginId)})`)).value;
    assert.equal(result.success, true, JSON.stringify(result));
    assert.equal(result.data.restartRequired, false);
    assert.deepEqual(installedArtifact(), artifact);
    const command = await pluginHelp();
    assert.equal(command.code, 0, JSON.stringify(command));
    assert.deepEqual(await status(up.connectionFile, pending), pending);
    await resume(up.connectionFile, pending, body);
  });
} catch (error) {
  failed = error;
  if (!(error instanceof assert.AssertionError)) evidence.error(error);
} finally {
  try { await stopHeadless(); }
  catch (error) { failed ??= error; evidence.error(error); }
  try { evidence.json('teardown', await test.finish({ clean: !failed })); }
  catch (error) { failed ??= error; evidence.error(error); }
  rmSync(temporary, { recursive: true, force: true });
  console.log(JSON.stringify(evidence.finish()));
}
if (failed) throw failed;

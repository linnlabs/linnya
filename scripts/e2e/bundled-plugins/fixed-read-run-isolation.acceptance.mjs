import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync, backup } from 'node:sqlite';
import { promisify } from 'node:util';
import { acceptance } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';

process.env.LINNYA_PLUGIN_RENDERER_BUNDLE = 'disk';
const file = 'scripts/e2e/bundled-plugins/fixed-read-run-isolation.acceptance.mjs';
const evidence = createEvidence('fixed-read-run-isolation', { files: [file] });
const test = acceptance(`fixed-read-run-isolation-${process.pid}`, { evidence });
const temporary = mkdtempSync(join(tmpdir(), 'linnya-fixed-read-'));
const CLI = resolve('apps/linnya-cli/bin/linnya.cjs');
const exec = promisify(execFile);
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

async function cli(connectionFile, args) {
  const options = {
    env: { ...process.env, LINNYA_CLI_CONNECTION_FILE: connectionFile },
    timeout: 35_000,
  };
  try {
    const { stdout } = await exec(process.execPath, [CLI, ...args], options);
    return { code: 0, value: JSON.parse(stdout) };
  } catch (error) {
    if (typeof error.code !== 'number' || !error.stderr) throw error;
    return { code: error.code, value: JSON.parse(error.stderr) };
  }
}

function database(read, readOnly = true) {
  const db = new DatabaseSync(up.workspaceDb, { readOnly });
  try { return read(db); }
  finally { db.close(); }
}

const toolCall = (name, args) => [
  'tools', 'call', name, '--project', projectId, '--new-session', '--args-json', JSON.stringify(args),
];
const pluginArgs = { plugin_id: pluginId, argv: ['--help'] };
const pluginCommand = () => toolCall('plugin_cli', pluginArgs);
const decisionAndOutput = id => database(db => db.prepare(`
  SELECT type,payload FROM events
  WHERE run_id=? AND type IN ('tool_call_decision','tool_output') ORDER BY rowid
`).all(id));

async function status(connectionFile, original) {
  const { code, value } = await cli(connectionFile, [
    'status', original.conversation_id, '--run', original.run_id,
  ]);
  assert.equal(code, 0, JSON.stringify(value));
  return value.run;
}

async function startAtInterruptedResult(name, args) {
  // 只在合成库中拒绝一次真实工具结果提交。原 call 和执行中断点由产品写入。
  database(db => db.exec(`
    CREATE TRIGGER probe_interrupted_tool_result BEFORE INSERT ON agent_tool_results
    BEGIN SELECT RAISE(ABORT, 'probe interrupted tool result'); END
  `), false);
  let command;
  try { command = await cli(up.connectionFile, toolCall(name, args)); }
  finally { database(db => db.exec('DROP TRIGGER probe_interrupted_tool_result'), false); }
  assert.notEqual(command.code, 0, JSON.stringify(command.value));
  const latest = database(db => db.prepare(`
    SELECT id AS run_id, conversation_id FROM runs ORDER BY rowid DESC LIMIT 1
  `).get());
  const paused = await status(up.connectionFile, latest);
  assert.equal(paused.status, 'paused', JSON.stringify(command.value));
  assert.equal(paused.pause.settled, true);
  assert.equal(paused.pause.reason, 'tool_reconciliation_required');
  assert.deepEqual(decisionAndOutput(paused.run_id).map(row => row.type), ['tool_call_decision']);
  return paused;
}

async function resume(connectionFile, paused) {
  const reply = await cli(connectionFile, ['resume', paused.conversation_id, '--run', paused.run_id]);
  assert.equal(reply.code, 0, JSON.stringify(reply.value));
  const done = await status(connectionFile, paused);
  assert.equal(done.status, 'completed');
  assert.equal(done.run_id, paused.run_id);
  assert.equal(done.turn_id, paused.turn_id);
  assert.notEqual(done.execution_id, paused.execution_id);
  const events = decisionAndOutput(done.run_id);
  assert.deepEqual(events.map(row => row.type), ['tool_call_decision', 'tool_output']);
  const output = JSON.parse(events[1].payload);
  assert.equal(output.tool_name, 'read_file');
  assert.equal(output.status, 'success');
  assert.ok(events[1].payload.includes(body), events[1].payload);
  return { original: paused, completed: done, output };
}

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
  assert.equal(database(db => Boolean(db.prepare(
    'SELECT 1 FROM enabled_plugins WHERE plugin_id=?'
  ).get(pluginId))), enabled);
  const contribution = await cli(up.connectionFile, pluginCommand());
  assert.equal(contribution.code === 0, enabled, JSON.stringify(contribution.value));
  if (!enabled) assert.match(JSON.stringify(contribution.value), /plugin_unavailable|未启用/);
  return { enabled, contribution: contribution.value };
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
  await click('button', '确定', '.modal-overlay--alert');
  await test.run('wait', '--expr', `(async () => (await window.electronAPI.plugins.list()).data.some(item => item.meta.id === ${JSON.stringify(id)} && item.state === 'missing'))()`);
}

async function startHeadless() {
  const dev = join(temporary, 'runtime-host');
  for (const directory of ['dist', 'extraResources', 'src/features/skills/builtin/skills', 'packages/parser-wasm/pkg-node']) {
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
  const written = await cli(up.connectionFile, toolCall('write_file', {
    locator: `workspace:/${note}`, content: body,
  }));
  assert.equal(written.code, 0, JSON.stringify(written.value));
  const node = database(db => db.prepare("SELECT id FROM workspace_nodes WHERE name=? AND project_id=? AND type='document'")
    .get(note, projectId));
  inode = `workspace:${node.id}`;
  const artifact = installedArtifact();
  const readArgs = { inode };

  if (!coldOnly && !uninstall) {
    await toggle(false);
    const paused = await startAtInterruptedResult('read_file', readArgs);
    await evidence.check(`桌面切换 ${pluginId} 时原 Markdown 只读运行保持可继续`, async () => {
      const enabled = await toggle(true);
      const after = await status(up.connectionFile, paused);
      assert.deepEqual(after, paused, '切换无关插件后原断点仍属于原执行');
      const dependent = await startAtInterruptedResult('plugin_cli', pluginArgs);
      const disabled = await toggle(false);
      const cancelled = await status(up.connectionFile, dependent);
      assert.equal(cancelled.status, 'cancelled');
      assert.ok(cancelled.error.message.includes(pluginId), cancelled.error.message);
      assert.deepEqual(await status(up.connectionFile, paused), paused);
      const reenabled = await toggle(true);
      assert.deepEqual(await status(up.connectionFile, paused), paused);
      assert.deepEqual(installedArtifact(), artifact);
      const resumed = await resume(up.connectionFile, paused);
      await test.run('open', node.id);
      await test.run('wait', '--expr', `document.body.innerText.includes(${JSON.stringify(body)})`);
      await test.run('shot');
      evidence.json('hot-switch', { projectId, inode, artifact, enabled, disabled, reenabled, cancelled, resumed });
    });
  }

  const paused = await startAtInterruptedResult('read_file', readArgs);
  const broad = await startAtInterruptedResult('read_file', { locator: `workspace:/${note}` });
  if (uninstall) {
    await evidence.check(`卸载 ${pluginId} 保留无关原读取并撤回相关调用`, async () => {
      const dependent = await startAtInterruptedResult('plugin_cli', pluginArgs);
      await clickStoreRemoval(pluginId);
      assert.deepEqual(await status(up.connectionFile, paused), paused);
      assert.equal((await status(up.connectionFile, dependent)).status, 'cancelled');
      const late = await cli(up.connectionFile, pluginCommand());
      assert.notEqual(late.code, 0, JSON.stringify(late.value));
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
    const resumed = await resume(connectionFile, paused);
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
    const pending = await startAtInterruptedResult('read_file', readArgs);
    const result = (await test.run('eval', `window.electronAPI.plugins.installBundled(${JSON.stringify(pluginId)})`)).value;
    assert.equal(result.success, true, JSON.stringify(result));
    assert.equal(result.data.restartRequired, false);
    assert.deepEqual(installedArtifact(), artifact);
    const command = await cli(up.connectionFile, pluginCommand());
    assert.equal(command.code, 0, JSON.stringify(command.value));
    assert.deepEqual(await status(up.connectionFile, pending), pending);
    await resume(up.connectionFile, pending);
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

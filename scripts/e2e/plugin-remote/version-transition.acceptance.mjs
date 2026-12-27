import assert from 'node:assert/strict';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { acceptance } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';
import { observeTree } from '../../development/features/desktop-probe/infrastructure/processTree.mjs';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';
import { cli, createToolCheckpoint, runLinnya } from '../bundled-plugins/toolCheckpoint.fixture.mjs';
import { startDevPluginCatalog } from './devPluginCatalog.fixture.mjs';
import { publishDevPluginVersion } from './publishNewerDevPluginVersion.mjs';

const pluginId = process.argv[2];
assert.ok(['canvas', 'slides'].includes(pluginId), 'Choose canvas or slides');
process.env.LINNYA_PLUGIN_RENDERER_BUNDLE = 'disk';
const evidence = createEvidence(`version-transition-${pluginId}`, { files: [
  ...['version-transition.acceptance.mjs', 'versionedCli.fixture.cjs', 'publishNewerDevPluginVersion.mjs', 'devPluginCatalog.fixture.mjs'].map(name => `scripts/e2e/plugin-remote/${name}`),
  'scripts/e2e/bundled-plugins/toolCheckpoint.fixture.mjs',
] });
const catalog = await startDevPluginCatalog({ plugin: pluginId });
const test = acceptance(`version-transition-${process.pid}`, { evidence });
const releases = [];
function publish(decoratesRead = false) {
  const release = publishDevPluginVersion({ pluginId, origin: new URL(catalog.url).origin, stageVersion({ staged, manifest, newer }) {
    const backend = './dist/backend/version-probe.cjs';
    copyFileSync(new URL('./versionedCli.fixture.cjs', import.meta.url), join(staged, 'dist/backend/versionedCli.cjs'));
    writeFileSync(join(staged, backend), `exports.backendPlugin = require('./versionedCli.cjs')(require('./index.cjs').backendPlugin, ${JSON.stringify(newer)}, ${decoratesRead});\n`);
    writeFileSync(join(staged, 'plugin.json'), JSON.stringify({ ...manifest, version: newer, entry: { ...manifest.entry, backend } }));
  } });
  releases.push(release);
  return release;
}
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
let up;
let fixture;
let failed;
const tool = (name, args) => cli(up.connectionFile, fixture.toolCall(name, args));
const callMarker = operation => runLinnya(up.connectionFile, fixture.pluginCommand([pluginId, 'version-probe', operation]));
async function marker() {
  const reply = await callMarker('inspect');
  assert.equal(reply.code, 0, JSON.stringify(reply));
  const state = JSON.parse(reply.stdout);
  const server = observeTree(up.electron).get(state.pid);
  assert.match(server?.command ?? '', /app-server-entry\.cjs/);
  return { ...state, desktopPid: up.electron.pid };
}
function installation(release) {
  const root = join(up.root, 'plugins', pluginId);
  const receipt = readJson(join(root, '.receipts', `${release.version}.json`));
  assert.equal(receipt.artifactSha512, release.sha512);
  assert.equal(receipt.catalog.keyId, 'linnya-plugins-dev-local');
  const pointer = readJson(join(root, 'active.json'));
  const installed = fixture.database(db => db.prepare('SELECT version,schema_version FROM installed_plugins WHERE plugin_id=? AND installed=1').get(pluginId));
  assert.equal(pointer.version, release.version);
  assert.equal(installed.version, release.version);
  return { pointer, installed, sha512: receipt.artifactSha512, sequence: receipt.catalog.sequence };
}
const store = async () => (await test.run('eval', `window.electronAPI.plugins.list().then(r=>r.data.find(p=>p.meta.id===${JSON.stringify(pluginId)}))`)).value;
try {
  const older = publish();
  up = await test.run('up', '--mode', 'bundled');
  const installed = (await test.run('eval', `window.electronAPI.plugins.installFromRemote(${JSON.stringify(pluginId)})`)).value;
  assert.equal(installed.success, true, JSON.stringify(installed));
  assert.equal(installed.data.version, older.version);
  up = await test.run('restart', '--mode', 'bundled', '--no-build');
  const { projectId } = await test.run('fixture', 'project-overview');
  fixture = createToolCheckpoint(up, projectId);
  const before = await marker();
  assert.equal(before.version, older.version);
  const initial = installation(older);
  async function installRelease(release) {
    const reply = (await test.run('eval', `window.electronAPI.plugins.installFromRemote(${JSON.stringify(pluginId)})`)).value;
    assert.equal(reply.success, true, JSON.stringify(reply));
    assert.equal(reply.data.version, release.version);
    assert.equal(reply.data.restartRequired, true);
    return installation(release);
  }
  const body = 'Existing Markdown during a signed plugin update.';
  const document = 'version-transition.md';
  const written = await tool('write_file', { locator: `workspace:/${document}`, content: body });
  assert.equal(written.code, 0, JSON.stringify(written));
  const { id } = fixture.database(db => db.prepare('SELECT id FROM workspace_nodes WHERE project_id=? AND name=?').get(projectId, document));
  const pauseRead = () => fixture.startAtInterruptedResult(fixture.toolCall('read_file', { inode: `workspace:${id}` }));
  const hot = await pauseRead();
  const cold = await pauseRead();
  const newer = publish();
  const buttons = (await test.run('snapshot', '--json', '--role', 'button', '--within', 'aside')).entries;
  const back = buttons.find(item => item.name === '返回');
  if (back) await test.run('click', back.ref);
  const nav = (await test.run('snapshot', '--json', '--role', 'button', '--within', 'aside')).entries.filter(item => item.name === '插件');
  assert.equal(nav.length, 1);
  await test.run('click', nav[0].ref);
  const updateButton = '.plugin-store-update-button:not([disabled])';
  await test.run('wait', '--selector', updateButton);
  const inflight = callMarker('hold');
  // inspect 走另一条正式请求，无需猜测第一条请求何时进入插件 execute。
  let entered;
  for (const deadline = Date.now() + 10_000; Date.now() < deadline;) {
    entered = await marker();
    if (entered.activeRunId) break;
    await delay(100);
  }
  assert.ok(entered.activeRunId, JSON.stringify(entered));
  const active = fixture.database(db => db.prepare('SELECT conversation_id,id AS run_id FROM runs WHERE id=?').get(entered.activeRunId));
  const running = await fixture.status(up.connectionFile, active);
  assert.equal(running.status, 'running');
  assert.deepEqual(fixture.decisionAndOutput(active.run_id).map(row => row.type), ['tool_call_decision']);
  await test.run('click', '--selector', updateButton);
  await test.run('wait', '--text', '重启后完全生效');
  await test.run('shot');
  await evidence.check('同进程更新后磁盘已激活新版，新命令仍执行旧版，原在途调用收到取消', async () => {
    const after = await marker();
    const result = await inflight;
    const finished = await fixture.status(up.connectionFile, active);
    const updated = installation(newer);
    const shop = await store();
    evidence.json('update', { initial, updated, shop, before, entered, after, running, finished, result, events: fixture.decisionAndOutput(active.run_id) });
    assert.equal(updated.installed.schema_version, initial.installed.schema_version);
    assert.ok(updated.sequence > initial.sequence);
    assert.equal(shop.meta.version, older.version);
    assert.equal(shop.pendingRestartVersion, newer.version);
    assert.deepEqual([after.desktopPid, after.pid, after.version], [before.desktopPid, before.pid, older.version]);
    assert.deepEqual(after.settled, { runId: active.run_id, aborted: true, version: older.version });
    assert.equal(finished.status, 'cancelled');
    assert.match(finished.error.message, /安装\/升级/);
    assert.notEqual(result.code, 0);
    const events = fixture.decisionAndOutput(active.run_id);
    assert.deepEqual(events.map(row => row.type), ['tool_call_decision', 'tool_output']);
    const [decision, output] = events.map(row => JSON.parse(row.payload));
    assert.equal(output.tool_call_id, decision.tool_call_id);
    assert.equal(output.status, 'error');
    assert.match(output.error, /cancelled/i);
  });
  await evidence.check('待重启升级保留无关固定读取的原断点', async () => {
    const retained = await fixture.status(up.connectionFile, hot);
    evidence.json('hot-read-state', { original: hot, retained });
    assert.deepEqual(retained, hot);
    evidence.json('hot-resume', await fixture.resume(up.connectionFile, hot, body));
  });
  await evidence.check('重开后新命令执行新版，已有 Markdown 断点按新装配复核后可恢复', async () => {
    up = await test.run('restart', '--mode', 'bundled', '--no-build');
    const reopened = await marker();
    assert.notEqual(reopened.pid, before.pid);
    assert.notEqual(reopened.desktopPid, before.desktopPid);
    assert.equal(reopened.version, newer.version);
    const shop = await store();
    assert.equal(shop.meta.version, newer.version);
    assert.equal(shop.pendingRestartVersion, undefined);
    const resumed = await fixture.resume(up.connectionFile, cold, body);
    await test.run('open', id);
    await test.run('wait', '--expr', `document.body.innerText.includes(${JSON.stringify(body)})`);
    await test.run('shot');
    evidence.json('reopened', { projectId, id, reopened, shop, installation: installation(newer), resumed });
  });
  await evidence.check('新版本开始参与 read_file 时冷恢复受阻，已依赖它的断点在再次升级时取消', async () => {
    const unbound = await pauseRead();
    const related = publish(true);
    await installRelease(related);
    assert.deepEqual(await fixture.status(up.connectionFile, unbound), unbound);
    up = await test.run('restart', '--mode', 'bundled', '--no-build');
    const serving = await marker();
    assert.equal(serving.version, related.version);
    const denied = await cli(up.connectionFile, ['resume', unbound.conversation_id, '--run', unbound.run_id]);
    assert.notEqual(denied.code, 0, JSON.stringify(denied));
    assert.equal(denied.value.error.code, 'capability_unavailable');
    const kept = await fixture.status(up.connectionFile, unbound);
    assert.equal(kept.status, 'paused');
    assert.equal(kept.execution_id, unbound.execution_id);
    assert.equal((await marker()).reads, serving.reads);
    const bound = await pauseRead();
    assert.ok((await marker()).reads > serving.reads);
    const next = publish(true);
    await installRelease(next);
    const cancelled = await fixture.status(up.connectionFile, bound);
    assert.equal(cancelled.status, 'cancelled');
    assert.match(cancelled.error.message, /安装\/升级/);
    evidence.json('changed-read-contribution', { unbound, kept, denied, serving, bound, cancelled, pending: next.version });
  });
} catch (error) {
  failed = error;
  if (error.code !== 'ERR_ASSERTION') evidence.error(error);
} finally {
  try { evidence.json('teardown', await test.finish({ clean: !failed })); }
  catch (error) { failed ??= error; evidence.error(error); }
  for (const release of releases.reverse()) release.restore();
  catalog.stop();
  console.log(JSON.stringify(evidence.finish()));
}
if (failed) throw failed;

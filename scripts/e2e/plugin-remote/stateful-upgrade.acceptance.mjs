import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { acceptance } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';
import { observeTree } from '../../development/features/desktop-probe/infrastructure/processTree.mjs';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';
import { cli, createToolCheckpoint } from '../bundled-plugins/toolCheckpoint.fixture.mjs';
import { startDevPluginCatalog } from './devPluginCatalog.fixture.mjs';
import { publishDevPluginVersion } from './publishNewerDevPluginVersion.mjs';

// 两个独立工作区从同一份旧制品开始。通过外部屏障精确释放原命令的业务回执。
process.env.LINNYA_PLUGIN_RENDERER_BUNDLE = 'disk';
const evidence = createEvidence('stateful-canvas-upgrade', { files: [
  ...['stateful-upgrade.acceptance.mjs', 'statefulCanvasRelease.fixture.cjs', 'publishNewerDevPluginVersion.mjs', 'devPluginCatalog.fixture.mjs'].map(f => 'scripts/e2e/plugin-remote/' + f),
  'scripts/e2e/bundled-plugins/toolCheckpoint.fixture.mjs',
] });
const catalog = await startDevPluginCatalog({ plugin: 'canvas' });
const barrier = mkdtempSync(join(tmpdir(), 'canvas-upgrade-drain-'));
const releaseFile = join(barrier, 'settle');
const canvas = 'workspace:/transition.canvas';
const json = path => JSON.parse(readFileSync(path, 'utf8'));
function publish(mode) {
  return publishDevPluginVersion({ pluginId: 'canvas', patchIncrement: mode === 'rename' ? 2 : 1, origin: new URL(catalog.url).origin, stageVersion({ staged, manifest, newer }) {
    const backend = './dist/backend/stateful-probe.cjs';
    const directory = join(staged, 'dist/backend');
    const migration = mode === 'original' ? null : { version: 2, description: 'Canvas receipt migration ' + mode,
      ...(mode === 'add' ? { compatibleFromBackendVersion: manifest.version } : {}),
      sql: mode === 'add' ? 'ALTER TABLE canvas_requests ADD COLUMN upgrade_generation INTEGER NOT NULL DEFAULT 2'
        : 'ALTER TABLE canvas_requests RENAME COLUMN payload_hash TO operation_hash' };
    if (mode === 'rename') {
      // 新代码读写新列，保留 v1 建库迁移原样，因此空库和既有库遵循同一迁移序列。
      const file = join(directory, 'index.cjs');
      const code = readFileSync(file, 'utf8');
      assert.match(code, /payload_hash TEXT NOT NULL/);
      assert.match(code, /row\.payload_hash/);
      writeFileSync(file, code.replace(/\bpayload_hash\b(?! TEXT NOT NULL)/g, 'operation_hash'));
    }
    copyFileSync(new URL('./statefulCanvasRelease.fixture.cjs', import.meta.url), join(directory, 'statefulCanvas.cjs'));
    writeFileSync(join(staged, backend), "exports.backendPlugin = require('./statefulCanvas.cjs')(require('./index.cjs').backendPlugin, " + JSON.stringify(newer) + ', ' + JSON.stringify(migration) + ', ' + JSON.stringify(releaseFile) + ');\n');
    const migrations = [...manifest.migrations];
    if (migration) migrations.push({ version: migration.version, description: migration.description });
    writeFileSync(join(staged, 'plugin.json'), JSON.stringify({ ...manifest, version: newer, entry: { ...manifest.entry, backend }, migrations }));
  } });
}
function success(reply) {
  assert.equal(reply.code, 0, JSON.stringify(reply));
  const data = reply.value.tool.payload.data;
  assert.equal(data.exit_code, 0, JSON.stringify(reply));
  return JSON.parse(data.stdout);
}

async function scenario(mode, original, sharedRelease) {
  const compatible = mode !== 'rename';
  rmSync(releaseFile, { force: true });
  const test = acceptance('canvas-migration-' + mode + '-' + process.pid, { evidence });
  let release, failed;
  try {
    let up = await test.run('up', '--mode', 'bundled');
    const install = (await test.run('eval', 'window.electronAPI.plugins.installFromRemote("canvas")')).value;
    assert.equal(install.data?.version, original.version, JSON.stringify(install));
    up = await test.run('restart', '--mode', 'bundled', '--no-build');
    const { projectId } = await test.run('fixture', 'project-overview');
    const fixture = createToolCheckpoint(up, projectId);
    const created = await cli(up.connectionFile, fixture.toolCall('write_file', { locator: canvas, content: '' }));
    assert.equal(created.code, 0, JSON.stringify(created));
    const conversation = created.value.conversation_id;
    const { id } = fixture.database(db => db.prepare('SELECT id FROM workspace_nodes WHERE project_id=? AND name=?').get(projectId, 'transition.canvas'));
    const invoke = (argv, input_files) => cli(up.connectionFile, ['tools', 'call', 'plugin_cli', '--conversation', conversation, '--args-json',
      JSON.stringify({ plugin_id: 'canvas', argv, input_files })]);
    const apply = id => invoke(['apply', canvas, '--ops-file', 'conversation:/inputs/ops.json', '--request-id', id],
      [{ name: 'ops.json', text: JSON.stringify([{ op: 'add', text: 'migration ' + id }]) }]);
    const receipt = id => invoke(['receipt', canvas, id]);
    async function marker() {
      const state = success(await cli(up.connectionFile, fixture.toolCall('plugin_cli', { plugin_id: 'canvas', argv: ['upgrade-state'] })));
      assert.match(observeTree(up.electron).get(state.pid)?.command ?? '', /app-server-entry\.cjs/);
      return { ...state, desktop: up.electron.pid };
    }
    function facts(expected) {
      const pointer = json(join(up.root, 'plugins/canvas/active.json'));
      const signed = json(join(up.root, 'plugins/canvas/.receipts', expected.version + '.json'));
      assert.equal(pointer.version, expected.version);
      assert.equal(signed.artifactSha512, expected.sha512);
      assert.equal(signed.catalog.keyId, 'linnya-plugins-dev-local');
      return fixture.database(db => {
        const installed = db.prepare("SELECT version,schema_version FROM installed_plugins WHERE plugin_id='canvas' AND installed=1").get();
        assert.equal(installed.version, expected.version);
        const columns = db.prepare('PRAGMA table_info(canvas_requests)').all().map(c => c.name);
        const hash = columns.includes('payload_hash') ? 'payload_hash' : 'operation_hash';
        return { installed, columns, digest: expected.sha512,
          generations: columns.includes('upgrade_generation')
            ? db.prepare('SELECT DISTINCT upgrade_generation FROM canvas_requests WHERE node_id=?').all(id).map(row => row.upgrade_generation) : [],
          integrity: db.prepare('PRAGMA integrity_check').get().integrity_check, foreign: db.prepare('PRAGMA foreign_key_check').all(),
          ledger: db.prepare('SELECT request_id,source_key,' + hash + ' AS hash,status,result_json FROM canvas_requests WHERE node_id=? ORDER BY request_id').all(id),
          document: db.prepare('SELECT sequence,next_card,maximum_revision FROM canvas_documents WHERE node_id=?').get(id),
          elements: db.prepare('SELECT element_id,element_json FROM canvas_elements WHERE node_id=? ORDER BY element_id').all(id),
          changes: db.prepare('SELECT sequence,changes_json FROM canvas_changes WHERE node_id=? ORDER BY sequence').all(id),
        };
      });
    }
    function effects(facts) {
      assert.equal(facts.integrity, 'ok');
      assert.deepEqual(facts.foreign, []);
      return [facts.document, facts.elements, facts.changes, facts.ledger];
    }
    const before = await marker();
    assert.equal(before.version, original.version);
    success(await apply('seed'));
    const seedReceipt = success(await receipt('seed'));
    const seed = facts(original);
    assert.equal(seed.installed.schema_version, 1);
    assert.equal(seed.ledger.length, 1);
    release = sharedRelease ?? publish('rename');
    sharedRelease?.setCatalogVisible(true);
    const buttons = (await test.run('snapshot', '--json', '--role', 'button', '--within', 'aside')).entries;
    const back = buttons.find(item => item.name === '返回');
    if (back) await test.run('click', back.ref);
    const nav = (await test.run('snapshot', '--json', '--role', 'button', '--within', 'aside')).entries.filter(item => item.name === '插件');
    assert.equal(nav.length, 1);
    await test.run('click', nav[0].ref);
    const update = '.plugin-store-update-button:not([disabled])';
    await test.run('wait', '--selector', update);
    const inflight = apply('in-flight');
    let active;
    for (const deadline = Date.now() + 12_000; Date.now() < deadline;) {
      active = await marker();
      if (active.waiting) break;
      await delay(100);
    }
    assert.ok(active.waiting, JSON.stringify(active));
    const run = { conversation_id: conversation, run_id: active.waiting.runId };
    const running = await fixture.status(up.connectionFile, run);
    assert.equal(running.status, 'running');
    const committed = facts(original);
    assert.deepEqual(committed.ledger.map(r => r.request_id), ['in-flight', 'seed']);
    assert.equal(committed.elements.length, seed.elements.length + 1);
    assert.deepEqual(fixture.decisionAndOutput(run.run_id).map(e => e.type), ['tool_call_decision']);
    // 对照组先交付同一笔原写入，再点同一个更新按钮；两组在重开前均处于相同版本。
    if (mode === 'control') {
      writeFileSync(releaseFile, '');
      success(await inflight);
      assert.equal((await fixture.status(up.connectionFile, run)).status, 'completed');
      assert.deepEqual(effects(facts(original)), effects(committed));
    }
    await test.run('click', '--selector', update);
    const listing = async () => (await test.run('eval', 'window.electronAPI.plugins.list().then(r=>r.data.find(p=>p.meta.id==="canvas"))')).value;
    let hot;
    if (mode === 'rename') {
      await evidence.check('改名迁移先停接目标命令，旧调用在原表上结算，其他插件继续服务', async () => {
        let shop;
        for (const deadline = Date.now() + 12_000; Date.now() < deadline;) {
          shop = await listing();
          if (shop.pendingRestartVersion === release.version) break;
          await delay(100);
        }
        assert.equal(shop.pendingRestartVersion, release.version);
        assert.equal(shop.meta.version, original.version);
        const schema = fixture.database(db => db.prepare("SELECT version,schema_version FROM installed_plugins WHERE plugin_id='canvas'").get());
        assert.equal(schema.schema_version, 1, '旧运行未结算时不能执行改名迁移');
        assert.deepEqual(effects(facts(original)), effects(committed));
        const denied = await cli(up.connectionFile, fixture.toolCall('plugin_cli', { plugin_id: 'canvas', argv: ['receipt', canvas, 'seed'] }));
        assert.notEqual(denied.code, 0);
        assert.match(JSON.stringify(denied.value), /plugin_unavailable|not accepting|等待重启/);
        const slides = await cli(up.connectionFile, fixture.toolCall('plugin_cli', { plugin_id: 'slides', argv: ['fonts', 'list', '--script', 'latin', '--target', 'local', '--limit', '2', '--format', 'json'] }));
        assert.equal(slides.code, 0, JSON.stringify(slides.value));
        assert.equal(success(slides).target, 'local');
        assert.equal((await fixture.status(up.connectionFile, run)).status, 'running');
        writeFileSync(releaseFile, '');
        const result = success(await inflight);
        assert.equal(result.sequence, active.waiting.result.sequence);
        assert.equal((await fixture.status(up.connectionFile, run)).status, 'completed');
        await test.run('wait', '--text', '重启后迁移');
        const isolated = (await test.run('eval', `Promise.all([
          window.electronAPI.plugins.setEnabled('canvas', true),
          window.electronAPI.plugins.rendererEntries(),
        ]).then(([toggle, entries]) => ({
          toggleOk: toggle.success,
          inRendererEntries: Array.isArray(entries.data) && entries.data.some(item => item.pluginId === 'canvas'),
          switchesOnCanvasCard: document.querySelector('[aria-label*="Canvas"] input.switch-control-input') !== null,
        }))`)).value;
        assert.deepEqual(isolated, { toggleOk: false, inRendererEntries: false, switchesOnCanvasCard: false });
        await test.run('shot');
        const events = fixture.decisionAndOutput(run.run_id);
        assert.deepEqual(events.map(e=>e.type), ['tool_call_decision','tool_output']);
        assert.equal(JSON.parse(events[1].payload).status,'success');
        hot = facts(original);
        assert.deepEqual(effects(hot), effects(committed));
        evidence.json('drained-before-migration', { before, active, run, result, events, denied, slides, shop, hot });
      });
    } else {
      await test.run('wait', '--text', '重启后完全生效');
      await test.run('shot');
      writeFileSync(releaseFile, '');
      const terminal = await inflight;
      const after = await marker();
      const status = await fixture.status(up.connectionFile, run);
      const migrated = facts(release);
      const shop = await listing();
      await evidence.check(mode === 'control' ? '升级前交付原请求，原运行只完成一次' : '兼容升级期间已提交的原调用交付一次成功结果', async () => {
        assert.deepEqual([after.desktop, after.pid, after.version], [before.desktop, before.pid, original.version]);
        assert.equal(shop.pendingRestartVersion, release.version);
        assert.equal(status.status, 'completed');
        assert.deepEqual(after.settled, { runId: run.run_id, aborted: false });
        const originalResult = success(terminal);
        assert.equal(originalResult.sequence, 2);
        assert.deepEqual(originalResult.results, active.waiting.result.results);
        const events = fixture.decisionAndOutput(run.run_id);
        assert.deepEqual(events.map(event => event.type), ['tool_call_decision', 'tool_output']);
        const [decision, output] = events.map(event => JSON.parse(event.payload));
        assert.equal(output.tool_call_id, decision.tool_call_id);
        assert.equal(output.status, 'success');
        assert.equal(migrated.installed.schema_version, 2);
        assert.deepEqual(effects(migrated), effects(committed));
        assert.deepEqual(success(await receipt('seed')), seedReceipt);
        success(await apply('after-update'));
        hot = facts(release);
        assert.deepEqual(hot.generations, [2]);
        assert.equal(hot.ledger.length, migrated.ledger.length + 1);
        assert.equal(hot.elements.length, migrated.elements.length + 1);
        assert.equal(hot.changes.length, migrated.changes.length + 1);
        evidence.json(mode + '-serving', { before, after, run, events, originalResult, shop, status, migrated, hot });
      });
    }
    up = await test.run('restart', '--mode', 'bundled', '--no-build');
    const reopened = await marker();
    const opening = facts(release);
    assert.deepEqual(effects(opening), effects(hot));
    assert.equal(opening.installed.schema_version, 2);
    assert.ok(opening.columns.includes(compatible ? 'upgrade_generation' : 'operation_hash'));
    assert.equal(opening.columns.includes('payload_hash'), compatible);
    const retrieved = success(await receipt('in-flight'));
    const retry = success(await apply('in-flight'));
    const replayed = facts(release);
    const newWrite = success(await apply('new-backend'));
    const final = facts(release);
    await test.run('open', id);
    await test.run('wait', '--selector', '[role="toolbar"][aria-label="画布命令"]', '--timeout', '30000');
    const visible = (await test.run('eval', `window.electronAPI['plugin:invoke']('canvas','canvas:read',{documentId:${JSON.stringify(id)}}).then(r=>({ok:r.success,text:JSON.stringify(r.data)}))`)).value;
    assert.equal(visible.ok, true);
    for (const { request_id } of final.ledger) assert.ok(visible.text.includes('migration ' + request_id), request_id);
    assert.equal(visible.text.includes('migration after-update'), compatible);
    await test.run('shot');
    evidence.json(mode + '-reopened', { reopened, retrieved, retry, newWrite, replayed, final });
    await evidence.check(mode + '：重启后新版查回原结果，同身份重试一次不重复，新写生效', () => {
      assert.equal(reopened.version, release.version);
      assert.notEqual(reopened.pid, before.pid);
      assert.notEqual(reopened.desktop, before.desktop);
      assert.equal(retrieved.receipt.status, 'committed');
      assert.deepEqual(retrieved.receipt.commit.results, active.waiting.result.results);
      assert.equal(retry.replayed, true);
      assert.equal(retry.sequence, active.waiting.result.sequence);
      assert.deepEqual(retry.results, active.waiting.result.results);
      assert.deepEqual(effects(replayed), effects(hot));
      assert.equal(final.ledger.length, hot.ledger.length + 1);
      assert.equal(final.elements.length, hot.elements.length + 1);
      assert.equal(final.changes.length, hot.changes.length + 1);
      assert.ok(final.ledger.some(r => r.request_id === 'new-backend' && r.status === 'committed'));
      effects(final);
    });
  } catch (error) { failed = error; throw error; }
  finally {
    try { evidence.json(mode + '-teardown', await test.finish({ clean: !failed })); }
    finally {
      if (sharedRelease) sharedRelease.setCatalogVisible(false);
      else release?.restore();
    }
  }
}
let original, compatibleRelease;
try {
  original = publish('original');
  compatibleRelease = publish('add');
  compatibleRelease.setCatalogVisible(false);
  for (const mode of ['control', 'add', 'rename']) {
    await scenario(mode, original, mode === 'rename' ? undefined : compatibleRelease);
  }
} catch (error) {
  if (!evidence.data.checks.some(check => check.status === 'failed')) evidence.error(error);
  throw error;
}
finally {
  compatibleRelease?.restore();
  original?.restore();
  catalog.stop();
  rmSync(barrier, { recursive: true, force: true });
  console.log(JSON.stringify(evidence.finish()));
}

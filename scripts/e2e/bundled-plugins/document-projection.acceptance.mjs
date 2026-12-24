import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { acceptance } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';

process.env.LINNYA_PLUGIN_RENDERER_BUNDLE = 'disk';
const evidence = createEvidence('document-projection', { files: ['scripts/e2e/bundled-plugins/document-projection.acceptance.mjs'] });
const test = acceptance(`document-projection-${process.pid}`, { evidence });
const { run } = test;
const exec = promisify(execFile);
let failed;
let db;
try {
  const up = await run('up', '--mode', 'bundled', '--no-build');
  const { projectId } = await run('fixture', 'project-overview');
  db = new DatabaseSync(up.workspaceDb);
  const document = db.prepare("SELECT id FROM workspace_nodes WHERE project_id=? AND type='presentation'").get(projectId);
  assert.ok(document);
  const inode = `workspace:${document.id}`;
  const snapshot = db.prepare('SELECT text FROM workspace_node_text_snapshots WHERE node_id=?').get(document.id);
  assert.match(snapshot.text, /Probe/);
  // 给这个合成节点的缓存加上标记，才能分辨启用时走正文 reader、停用时走快照。
  const cached = 'Snapshot only: ' + snapshot.text;
  assert.equal(db.prepare('UPDATE workspace_node_text_snapshots SET text=? WHERE node_id=?').run(cached, document.id).changes, 1);
  const read = async label => {
    const args = ['-s', 'linnya:cli', 'tools', 'call', 'read_file', '--project', projectId, '--args-json', JSON.stringify({ inode })];
    let result;
    try { result = JSON.parse((await exec('pnpm', args, { env: { ...process.env, LINNYA_CLI_CONNECTION_FILE: up.connectionFile }, timeout: 45_000 })).stdout); }
    catch (error) {
      if (!error.stderr) throw error;
      result = JSON.parse(error.stderr);
    }
    assert.equal(result.tool.payload.tool_name, 'read_file');
    evidence.json(label, { inode, projectId, ok: result.ok, content: result.tool.content, payload: result.tool.payload });
    return result;
  };
  const toggle = async enabled => {
    const response = (await run('eval', `window.electronAPI.plugins.setEnabled('slides',${enabled})`)).value;
    assert.equal(response.success, true, JSON.stringify(response));
    assert.equal(Boolean(db.prepare("SELECT 1 FROM enabled_plugins WHERE plugin_id='slides'").get()), enabled);
    await run('reload');
  };
  await evidence.check('启用时同一项目节点可从 CLI 读正文并打开演示稿', async () => {
    const result = await read('active');
    assert.equal(result.ok, true);
    assert.ok(result.tool.content.includes(snapshot.text));
    assert.ok(!result.tool.content.includes(cached));
    await run('open', document.id);
    await run('wait', '--selector', '.slides-page');
    await run('shot', '--selector', '.slides-page');
  });
  await evidence.check('停用后保留原 inode，CLI 读取持久快照，桌面拒绝重新打开已撤下的类型', async () => {
    await toggle(false);
    const result = await read('disabled-snapshot');
    assert.equal(result.ok, true);
    assert.ok(result.tool.content.includes(cached));
    const open = await test.probe('open', document.id);
    assert.equal(open.ok, false);
    assert.match(open.error.message, /unsupported document node type: presentation|document type plugin disabled: slides/);
    await run('wait', '--selector', '.slides-page', '--state', 'detached');
    evidence.json('disabled-open', open.error);
  });
  await evidence.check('同一停用节点缺快照时明确失败，重新启用后真实类型 reader 仍可读取', async () => {
    // 只对探针创建的一个演示稿移除派生快照；原项目节点和插件修订保持原样。
    assert.equal(db.prepare('DELETE FROM workspace_node_text_snapshots WHERE node_id=?').run(document.id).changes, 1);
    const unavailable = await read('disabled-no-snapshot');
    assert.equal(unavailable.ok, false);
    assert.match(unavailable.tool.content, /Slides 插件未启用/);
    await toggle(true);
    const restored = await read('reactivated');
    assert.equal(restored.ok, true);
    assert.ok(restored.tool.content.includes(snapshot.text));
    await run('open', document.id);
    await run('wait', '--selector', '.slides-page');
    await run('shot', '--selector', '.slides-page');
  });
  await evidence.check('画布内层只读预览显示本项目正文，切换项目后卸载', async () => {
    const other = db.prepare('SELECT id, name FROM projects WHERE id<>?').get(projectId);
    assert.ok(other);
    await run('open', projectId, '--overview');
    const clickSidebar = async (name, role = 'button') => {
      const { entries } = await run('snapshot', '--json', '--within', 'aside', '--role', role, '--max-lines', '160');
      const targets = entries.filter(entry => entry.name === name);
      assert.equal(targets.length, 1, JSON.stringify(entries.map(entry => entry.name)));
      await run('click', targets[0].ref);
    };
    await clickSidebar('文件', 'radio');
    await clickSidebar('新建');
    await run('click', 'text=画布');
    const add = '.canvas-command-bar button[aria-label="添加文档"]';
    await run('wait', '--selector', add);
    await run('click', '--selector', add);
    const picker = '.canvas-document-picker';
    await run('wait', '--selector', `${picker} .canvas-panel-row`);
    const { entries } = await run('snapshot', '--json', '--role', 'button', '--within', picker);
    const matches = entries.filter(entry => entry.name.includes('行业报告'));
    assert.equal(matches.length, 1, JSON.stringify(entries.map(entry => entry.name)));
    await run('click', matches[0].ref);
    const detail = '.canvas-document-detail-ready .canvas-document-detail-body';
    const expected = '储能需求增长';
    const text = `document.querySelector(${JSON.stringify(detail)})?.innerText`;
    await run('wait', '--expr', `${text}?.includes(${JSON.stringify(expected)})`, '--timeout', '20000');
    evidence.json('canvas-detail', { projectId, content: (await run('eval', text)).value });
    await run('shot', '--selector', detail);
    await run('open', other.id, '--overview');
    await run('wait', '--selector', '.project-overview');
    await run('wait', '--selector', '.canvas-document-detail', '--state', 'detached');
    assert.equal((await run('eval', `document.querySelector('.project-overview').innerText.includes(${JSON.stringify(other.name)})`)).value, true);
    const sidebar = (await run('eval', `document.querySelector('aside .project-files-panel').innerText`)).value;
    evidence.json('canvas-left-project', { projectId: other.id, name: other.name, sidebar });
    await run('shot', '--selector', 'aside');
    assert.match(sidebar, /暂无文件/);
    assert.doesNotMatch(sidebar, /计划\.md|未命名画布/);
  });
} catch (error) {
  failed = error;
  if (!(error instanceof assert.AssertionError)) evidence.error(error);
} finally {
  db?.close();
  try { evidence.json('teardown', await test.finish({ clean: !failed })); }
  catch (error) { failed ??= error; evidence.error(error); }
  console.log(JSON.stringify(evidence.finish()));
}
if (failed) throw failed;

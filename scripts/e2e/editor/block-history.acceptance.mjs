import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { acceptance } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';

const exec = promisify(execFile);
const evidence = createEvidence('editor-block-history', {
  files: ['scripts/e2e/editor/block-history.acceptance.mjs'],
});
const test = acceptance(`block-history-${process.pid}`, { evidence });
const { run } = test;
const blocks = '.ProseMirror > .root-block-outer';
const first = `${blocks}:first-child`;

async function prepare({ connectionFile, workspaceDb }) {
  const cli = async (...args) => {
    const { stdout } = await exec('pnpm', ['-s', 'linnya:cli', ...args], {
      env: { ...process.env, LINNYA_CLI_CONNECTION_FILE: connectionFile }, timeout: 30_000,
    });
    const result = JSON.parse(stdout);
    assert.equal(result.ok, true, JSON.stringify(result.error));
    return result;
  };
  const { project } = await cli('projects', 'create', '块历史验收');
  const write = (name, content) => cli('tools', 'call', 'write_file', '--project', project.project_id,
    '--args-json', JSON.stringify({ locator: `workspace:/${name}`, content }));
  await write('计划.md', '# 计划\n\n整理下一步。');
  const paragraphs = Array.from({ length: 1502 }, (_, i) => `这是长文的第 ${i + 2} 块。`);
  await write('长文.md', ['# 大文档首块', ...paragraphs].join('\n\n'));
  const db = new DatabaseSync(workspaceDb, { readOnly: true });
  try {
    const byName = db.prepare('SELECT id FROM workspace_nodes WHERE project_id = ? AND name = ?');
    return {
      small: byName.get(project.project_id, '计划.md').id,
      large: byName.get(project.project_id, '长文.md').id,
    };
  } finally { db.close(); }
}

async function openDocument(id, count, title) {
  await run('open', id);
  await run('wait', '--expr', `document.querySelectorAll('${blocks}').length === ${count} &&
    document.querySelector('${first} h1')?.textContent === '${title}'`);
}

async function chooseAction(label) {
  await run('hover', '--selector', `${first} .root-block`);
  await run('wait', '--selector', `${first} .drag-handle`);
  // 两个手柄重叠时按用户实际点击的位置命中最上层，继续验证打开后的整套面板。
  const { value: center } = await run('eval', `(() => {
    const r = document.querySelector('${first} .drag-handle').getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2].join(',');
  })()`);
  await run('click', '--at', center);
  await run('click', `text=${label}`);
}

async function checkHistory(title) {
  await chooseAction('记录一个版本');
  await run('wait', '--selector', `${first} .block-version-handle`, '--state', 'attached');
  await chooseAction('查看历史版本');
  await run('wait', '--expr', `document.querySelector('${first} .history-side-by-side-panel')?.textContent.includes('${title}')`);
  await run('shot', '--selector', first, '--pad', '50');
  const { value: history } = await run('eval', `(() => {
    const block = document.querySelector('${first}');
    const count = selector => block.querySelectorAll(selector).length;
    const exits = [...block.querySelectorAll('.history-timeline button')]
      .filter(button => button.textContent.trim() === '退出');
    return {
      // 只统计主编辑器的直属块，历史快照中也有只读的 ProseMirror。
      blocks: block.parentElement.querySelectorAll(':scope > .root-block-outer').length,
      counts: {
        headers: count('.block-history-side-by-side-header'),
        snapshots: count('.history-side-by-side-panel'),
        timelines: count('.history-timeline'),
        exits: exits.length,
      },
      exitBounds: exits.map(button => button.getBoundingClientRect().toJSON()),
    };
  })()`);
  evidence.json('first-block-history', history);
  assert.deepEqual(history.counts, { headers: 1, snapshots: 1, timelines: 1, exits: 1 });
  await run('click', 'text=退出');
  await run('wait', '--selector', `${first} .history-timeline`, '--state', 'detached');
}

let failed;
try {
  const documents = await prepare(await run('up', '--size', '1400x900', '--mode', 'dev'));
  await openDocument(documents.small, 2, '计划');
  await run('wait', '--selector', `${first} .drag-handle`, '--state', 'attached');
  await evidence.check('从小文档切到大文档后首块只有一套历史面板', async () => {
    await openDocument(documents.large, 1503, '大文档首块');
    await checkHistory('大文档首块');
  });
  await evidence.check('切回小文档后首块仍可打开和退出历史', async () => {
    await openDocument(documents.small, 2, '计划');
    await checkHistory('计划');
  });
} catch (error) {
  failed = error;
  if (!evidence.data.checks.some(check => check.status === 'failed')) evidence.error(error);
} finally {
  try { evidence.json('cleanup', await test.finish({ clean: !failed })); }
  catch (error) { failed ??= error; evidence.error(error); }
}
console.log(JSON.stringify({ ok: !failed, ...evidence.finish(), error: failed?.message }));
if (failed) process.exitCode = 1;

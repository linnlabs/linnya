import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { acceptance } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';
import { connectProbePage } from '../../development/features/desktop-probe/orchestration/probeClient.mjs';
import { evaluate } from '../../development/features/desktop-probe/infrastructure/cdpClient.mjs';
import { captureViewport } from '../../development/features/desktop-probe/orchestration/probeObservation.mjs';
import { pageFacts } from '../../development/features/desktop-probe/orchestration/probePage.mjs';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';

const evidence = createEvidence('canvas-document-fade', {
  files: ['scripts/e2e/canvas-plugin/document-fade.acceptance.mjs'],
});
const test = acceptance(`canvas-document-fade-${process.pid}`, { evidence });
const { run } = test;
const exec = promisify(execFile);
// 两个标题等高且字形差异明显，正文的位置和内容始终不变。
const first = '采集测量 A';
const second = '目录正文 B';

async function prepare(up) {
  const { projectId } = await run('fixture', 'perf-regression');
  const input = join(up.root, 'document-input.json');
  async function change(tool, args) {
    await writeFile(input, JSON.stringify({ locator: 'workspace:/录制长文.md', ...args }));
    const { stdout } = await exec('pnpm', [
      '-s', 'linnya:cli', 'tools', 'call', tool, '--project', projectId, '--args-file', input,
    ], { env: { ...process.env, LINNYA_CLI_CONNECTION_FILE: up.connectionFile }, timeout: 30_000 });
    const result = JSON.parse(stdout);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
  }
  const paragraphs = Array.from({ length: 630 }, (_, i) =>
    '测量' + i + '。' + '这是只用于测量录制开销的合成长文。比较重复文字的显示与卡片更新。'.repeat(2));
  await change('write_file', { content: ['# ' + first, ...paragraphs].join('\n\n') });
  const db = new DatabaseSync(up.workspaceDb, { readOnly: true });
  try {
    const { id } = db.prepare("SELECT id FROM workspace_nodes WHERE project_id=? AND type='canvas'").get(projectId);
    await run('open', id);
  } finally {
    db.close();
  }
  const add = 'button[aria-label="添加文档"]';
  await run('wait', '--selector', add);
  await run('click', '--selector', add);
  await run('wait', '--selector', '.canvas-document-picker .canvas-panel-row');
  const rows = await run('snapshot', '--json', '--within', '.canvas-document-picker', '--role', 'button');
  const row = rows.entries.find(item => item.name.includes('录制长文'));
  await run('click', row.ref);
  await run('wait', '--expr', `document.querySelector(".canvas-document-detail-body h1")?.textContent === "${first}"`);
  return (old_string, new_string) => change('edit_file', { old_string, new_string });
}

// 选中时显示的是 DOM 详情，点空白处后才是要验证的画布位图。
// 用标题定位卡片，标题变化证明采到了换稿过程，亮度只看下方未编辑的段落。
async function bitmapArea(cdp) {
  const box = await evaluate(cdp, `(() => {
    const title = document.querySelector('.canvas-document-detail-body h1').getBoundingClientRect();
    const body = document.querySelector('.canvas-document-detail-body').getBoundingClientRect();
    return { x: title.x, y: title.y, width: title.width, heading: title.height, height: body.bottom - title.y - 20 };
  })()`);
  await run('click', '--at', [box.x - 60, box.y].join(','));
  await run('wait', '--expr', '!document.querySelector(".canvas-document-detail-body")');
  await run('wait', '--settle');
  return box;
}

async function measure(cdp, box, change, from, to) {
  const viewport = await pageFacts(cdp);
  const clip = [box.x, box.y, box.width, box.height];
  const start = performance.now();
  const frames = [];
  async function sample() {
    const { buffer, width } = await captureViewport(cdp, viewport, clip);
    const ms = performance.now() - start;
    const pixels = await sharp(buffer).greyscale().raw().toBuffer();
    const title = pixels.subarray(0, width * box.heading);
    const body = pixels.subarray(width * (box.heading + 8));
    const brightness = body.reduce((a, b) => a + b, 0) / body.length;
    const base = frames[0];
    const difference = base ? title.reduce((sum, x, i) => sum + Math.abs(x - base.title[i]), 0) / title.length : 0;
    frames.push({ ms, title, buffer, difference, brightness, shift: base ? brightness - base.brightness : 0 });
  }
  function stable() {
    const last = frames.at(-1);
    return last.difference > 10 && frames.slice(-3).every(frame => frame.title.equals(last.title));
  }
  await sample();
  // CLI 返回时渲染器可能已经换稿，从发出请求起连续取样，等标题确实改变且稳定再结束。
  async function sampleTransition() {
    while (performance.now() - start < 10_000) {
      await sample();
      if (stable()) break;
    }
  }
  await Promise.all([change(from, to), sampleTransition()]);
  const last = frames.at(-1);
  const peak = frames.reduce((a, b) => Math.abs(a.shift) >= Math.abs(b.shift) ? a : b);
  const timeline = frames.map(({ ms, brightness, shift, difference }) => ({ ms, brightness, shift, difference }));
  evidence.json('fade-' + to.at(-1), { from, to, box, timeline });
  const film = join(evidence.directory, 'fade-' + to.at(-1) + '.png');
  await sharp([frames[0].buffer, peak.buffer, last.buffer], { join: { across: 3 } }).png().toFile(film);
  evidence.artifact(film, '改稿前、正文亮度偏移最大帧、改稿后');
  // 没有文字、标题没换或只采到首尾两张静态图都不能判成通过，也不能用作亮度回归的反向证据。
  if (frames[0].brightness > 245 || !stable()
    || !frames.some(frame => frame.difference > last.difference * 0.2 && frame.difference < last.difference * 0.8)) {
    throw new Error('未采到完整的长文卡标题叠化过程');
  }
  return peak.shift;
}

let failed;
try {
  const up = await run('up', '--size', '1280x800');
  const change = await prepare(up);
  const { cdp } = await connectProbePage(test.name);
  try {
    const box = await bitmapArea(cdp);
    // 按 0–255 的灰度均值评估，预留字形抗锯齿的波动，同时拦住线性叠化造成的整段变淡。
    const peaks = [
      await measure(cdp, box, change, first, second),
      await measure(cdp, box, change, second, first),
    ];
    await evidence.check('长文卡两次换稿途中未改文字亮度偏移均不超过两级', () => {
      assert.ok(peaks.every(value => Math.abs(value) <= 2), '两次峰值偏移 ' + peaks.join(', '));
    });
  } finally {
    cdp.close();
  }
} catch (error) {
  failed = error;
  if (!(error instanceof assert.AssertionError)) evidence.error(error);
} finally {
  try { evidence.json('teardown', await test.finish({ clean: true })); }
  catch (error) { failed ??= error; evidence.error(error); }
  console.log(JSON.stringify(evidence.finish()));
}
if (failed) throw failed;

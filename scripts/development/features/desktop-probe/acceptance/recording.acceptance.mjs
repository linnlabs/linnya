import assert from 'node:assert/strict';
import { readFile, mkdir, rename, symlink, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { recordWindow } from '../../dev-recording/orchestration/recordWindow.mjs';
import { connectProbePage } from '../orchestration/probeClient.mjs';
import { evaluate, waitFor } from '../infrastructure/cdpClient.mjs';
const rows = async file =>
  (await readFile(file, 'utf8'))
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line));

export async function verifyWindowRecording(up, name, run) {
  const root = join(up.root, 'recording-acceptance');
  await mkdir(root);
  const logDirectory = join(root, 'logs');
  await mkdir(logDirectory);
  const day = new Date();
  const stamp = [
    day.getFullYear(),
    String(day.getMonth() + 1).padStart(2, '0'),
    String(day.getDate()).padStart(2, '0'),
  ].join('-');
  await symlink(up.logs.renderer, join(logDirectory, `renderer-${stamp}.jsonl`));
  const dir = join(root, 'take');
  const capture = await recordWindow(up.cdpPort, up.viteUrl, dir, { logDirectory });
  const { cdp } = await connectProbePage(name);
  let manifest;
  try {
    await evaluate(
      cdp,
      `document.getElementById('verify').addEventListener('click',()=>{document.body.style.background='#00ff00';console.warn('recording-aligned')},{once:true})`
    );
    await run('click', '#verify');
    await run('type', 'private-content', '#input');
    await run('scroll', '#scrollbox', '--dy', '130');
    await run('reload');
    await run('click', '#animate');
    await sleep(180);
  } finally {
    cdp.close();
    manifest = await capture.stop();
  }
  assert.equal(manifest.status, 'complete', JSON.stringify(manifest.errors));
  assert.deepEqual(
    manifest.segments.map(s => s.reason),
    ['start', 'reload']
  );
  const actions = await rows(join(dir, 'actions.jsonl'));
  assert.ok(!JSON.stringify(actions).includes('private-content'));
  assert.ok(actions.some(a => a.kind === 'scroll'));
  assert.ok(actions.some(a => a.kind === 'input' && a.length > 0));
  assert.ok(actions.some(a => a.target?.selector === '#animate' && a.segment === 2));
  const click = actions.find(a => a.target?.selector === '#verify' && a.kind === 'click');
  const log = (await rows(join(dir, 'renderer-log.jsonl'))).find(e =>
    e.text.includes('recording-aligned')
  );
  assert.equal(log.segment, click.segment);
  const index = await rows(join(dir, 'frames.jsonl'));
  const canvas = createCanvas(1, 1),
    ctx = canvas.getContext('2d');
  let changed, previous;
  for (const frame of index.filter(f => f.segment === click.segment && f.ms >= click.ms - 100)) {
    const image = await loadImage(await readFile(join(dir, frame.file)));
    ctx.drawImage(image, frame.width - 12, frame.height - 12, 1, 1, 0, 0, 1, 1);
    const [red, green, blue] = ctx.getImageData(0, 0, 1, 1).data;
    if (green - Math.max(red, blue) > 80) {
      changed = frame;
      break;
    }
    previous = frame;
  }
  assert.ok(changed, '缺少点击后的绿色画面');
  const uncertainty = manifest.segments[0].clockStart.uncertaintyMs;
  assert.ok(
    Math.abs(click.ms - log.ms) < 80 &&
      changed.ms >= click.ms - uncertainty &&
      changed.ms - click.ms < 100,
    JSON.stringify({ click, log, changed, previous, uncertainty })
  );
  assert.ok(index.some(f => f.segment === 2));
  assert.ok((await rows(join(dir, 'app-timing.jsonl'))).length > 0);
  const end = await readFile(join(dir, 'actions.jsonl'), 'utf8');
  await run('click', '#verify');
  assert.equal(await readFile(join(dir, 'actions.jsonl'), 'utf8'), end);
  // 新建空文件并不能模拟写盘失败。实际移开图像目录，已有帧在停止后还原、逐张核实。
  const partialDir = join(root, 'partial');
  const partial = await recordWindow(up.cdpPort, up.viteUrl, partialDir);
  let result;
  try {
    await run('click', '#animate');
    await waitFor(async () => (await readdir(join(partialDir, 'frames'))).length > 0, '首张录制帧');
    await rename(join(partialDir, 'frames'), join(partialDir, 'saved'));
    await run('click', '#animate');
    await sleep(120);
  } finally {
    result = await partial.stop();
    await rename(join(partialDir, 'saved'), join(partialDir, 'frames'));
  }
  assert.equal(result.status, 'partial');
  assert.ok(result.errors.some(e => e.includes('ENOENT')));
  for (const f of await rows(join(partialDir, 'frames.jsonl')))
    assert.equal((await readFile(join(partialDir, f.file))).length, f.bytes);
  return {
    segments: manifest.segments.length,
    clickMs: click.ms,
    visibleMs: changed.ms,
    logMs: log.ms,
    partial: result.status,
  };
}

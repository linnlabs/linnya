import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { readFile, mkdir, rename, symlink, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { observeDocument } from '../../../../../src/electron-main/development/recording-observer/observeDocument.mjs';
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
  const store = join(root, '_dev_data', 'probe-recordings');
  await mkdir(store, { recursive: true });
  const dir = join(store, 'take');
  const { cdp } = await connectProbePage(name);
  const requestedAt = Date.now();
  const { frameTree } = await cdp.send('Page.getFrameTree');
  const { executionContextId } = await cdp.send('Page.createIsolatedWorld', {
    frameId: frameTree.frame.id,
    worldName: 'early-test',
  });
  await cdp.send('Runtime.evaluate', {
    contextId: executionContextId,
    expression: `(${observeDocument})(true)`,
  });
  await run('click', '#hover'); // 此刻写盘端甚至还没连接，第一次点击必须保存一次。
  const capture = await recordWindow(up.cdpPort, up.viteUrl, dir, {
    logDirectory,
    early: true,
    requestedAt,
  });
  // 页内采样只保留同源脚本。重载前后都要能从同一份录制读出各自的函数和源码位置。
  const timerSource = new URL('/recording-fixture.js', up.viteUrl).href;
  async function recordTimer(segment) {
    await evaluate(
      cdp,
      `setTimeout(function recordedTimer() {
      const start = performance.now();
      while (performance.now() - start < 180) {}
      document.body.style.background = 'blue';
    }, 0); void 0;
    //# sourceURL=${timerSource}`
    );
    await waitFor(async () => {
      const frames = await rows(join(dir, 'long-frame-cpu.jsonl'));
      return frames.some(f => f.segment === segment && f.functions[0]?.name === 'recordedTimer');
    }, '耗时定时器归因');
  }
  let manifest;
  try {
    await evaluate(
      cdp,
      `document.getElementById('verify').addEventListener('click',()=>{document.body.style.background='#00ff00';console.warn('recording-aligned')},{once:true})`
    );
    await run('click', '#verify');
    await run('type', 'private-content', '#input');
    for (const type of ['keyDown', 'keyUp'])
      await cdp.send('Input.dispatchKeyEvent', { type, key: '🪶', code: 'KeyF' });
    await run('press', 'Enter');
    await run('scroll', '#scrollbox', '--dy', '130');
    await recordTimer(1);
    await run('reload');
    await run('click', '#animate');
    await recordTimer(2);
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
  assert.ok(!JSON.stringify(actions).includes('🪶'));
  assert.ok(actions.some(a => a.kind === 'key' && a.key === 'Enter'));
  assert.equal(
    actions.filter(a => a.kind === 'click' && a.target?.selector === '#hover').length,
    1
  );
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
  assert.ok(index.every(f => manifest.segments.some(s => s.id === f.segment)), '每张图包括首图都应能定位到文档段');
  assert.ok(index.some(f => f.segment === 2));
  assert.ok((await rows(join(dir, 'app-timing.jsonl'))).length > 0);
  const end = await readFile(join(dir, 'actions.jsonl'), 'utf8');
  await run('click', '#verify');
  assert.equal(await readFile(join(dir, 'actions.jsonl'), 'utf8'), end);
  // 新建空文件并不能模拟写盘失败。实际移开图像目录，已有帧在停止后还原、逐张核实。
  const partialDir = join(store, 'partial');
  const partial = await recordWindow(up.cdpPort, up.viteUrl, partialDir);
  let result;
  try {
    await run('click', '#animate');
    await waitFor(async () => (await readdir(join(partialDir, 'frames'))).length > 0, '首张录制帧');
    await rename(join(partialDir, 'frames'), join(partialDir, 'saved'));
    await run('reload');
    await run('click', '#animate');
    await sleep(120);
  } finally {
    result = await partial.stop();
    await rename(join(partialDir, 'saved'), join(partialDir, 'frames'));
  }
  assert.equal(result.status, 'partial');
  assert.ok(result.errors.some(e => e.includes('ENOENT')));
  assert.ok(result.errors.some(e => e.includes('第 2 段未保存画面')));
  for (const f of await rows(join(partialDir, 'frames.jsonl')))
    assert.equal((await readFile(join(partialDir, f.file))).length, f.bytes);
  const query = async (...args) =>
    JSON.parse(
      (
        await promisify(execFile)(
          process.execPath,
          [fileURLToPath(new URL('../bin/probe.mjs', import.meta.url)), 'recordings', ...args],
          { env: { ...process.env, LINNYA_DEV_INSTANCE_ROOT: root } }
        )
      ).stdout
    );
  const latest = await query('show', 'latest');
  assert.equal(latest.manifest.status, 'partial');
  const complete = await query('show', 'take');
  assert.equal(complete.actions[0].firstInSegment, true);
  assert.equal(complete.actions[0].beforeFirstImageReceived, true);
  const timers = [1, 2].map(segment => {
    const timer = complete.longFrames.find(
      f => f.segment === segment && f.functions?.[0]?.name === 'recordedTimer'
    );
    assert.ok(timer, JSON.stringify(complete.longFrames));
    const hit = timer.functions[0];
    assert.equal(hit.source, timerSource);
    assert.ok(hit.line > 0 && hit.column > 0 && hit.samples > 1);
    return hit;
  });
  assert.ok(complete.manifest.cpuSampling.overhead);
  const number = complete.actions.find(
    a => a.target?.selector === '#verify' && a.kind === 'click'
  ).number;
  const sheet = await query(
    'frames',
    'take',
    '--around',
    `#${number}`,
    '--span',
    '250',
    '--clip',
    '0,0,80,80'
  );
  assert.ok(sheet.frames.some(f => f.sequence === changed.sequence) || sheet.matched > 12);
  assert.ok((await readFile(sheet.artifacts[0].path)).length > 0);
  return {
    segments: manifest.segments.length,
    timers,
    clickMs: click.ms,
    visibleMs: changed.ms,
    logMs: log.ms,
    partial: result.status,
  };
}

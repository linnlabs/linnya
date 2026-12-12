import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { acceptance } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';
import { connectProbePage } from '../../development/features/desktop-probe/orchestration/probeClient.mjs';
import { evaluate, waitFor } from '../../development/features/desktop-probe/infrastructure/cdpClient.mjs';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';

const evidence = createEvidence('canvas-managed-images', {
  files: ['scripts/e2e/canvas-plugin/managed-images.acceptance.mjs'],
});
const test = acceptance(`canvas-managed-images-${process.pid}`, { evidence });
const { run } = test;

// 通过正式读写通道准备锁定卡，不先打开画布，避免提前填入前台图片缓存。
async function seed(documentId) {
  const viewId = crypto.randomUUID();
  const call = async (channel, body) => {
    const result = await window.electronAPI['plugin:invoke']('canvas', 'canvas:' + channel, { documentId, ...body });
    if (!result.success) throw new Error(channel + ': ' + result.error);
    return result.data;
  };
  const image = document.createElement('canvas');
  // 原图比拖宽后的正文区还宽，改宽时图片应等比长高，沿用旧高度也会裁掉它。
  image.width = 480;
  image.height = 240;
  const ctx = image.getContext('2d');
  ctx.fillStyle = '#e83669';
  ctx.fillRect(0, 0, 240, 240);
  ctx.fillStyle = '#123cdb';
  ctx.fillRect(240, 0, 240, 240);
  await call('read', { viewId });
  try {
    const { assetId } = await call('prepare-image', { bytesBase64: image.toDataURL().split(',')[1] });
    const content = { type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: '锁定文字卡 · 受管插图' }] },
      { type: 'image', attrs: { assetId, src: 'asset:' + assetId, alt: '双色样图' } },
    ] };
    const result = await call('commit', { viewId, requestId: crypto.randomUUID(), operations: [
      { op: 'addText', locked: true, heightMode: 'auto', x: -160, y: -115, width: 320, height: 230, content },
    ] });
    return result.results[0].status;
  } finally {
    await call('close', { viewId });
  }
}

// 两种颜色都要进入最终画面；只查 img.complete 会把已失败的图片也算成加载成功。
async function imagePixels(shot) {
  const pixels = await sharp(shot.artifacts[0].path).removeAlpha().raw().toBuffer();
  let red = 0, blue = 0;
  for (let i = 0; i < pixels.length; i += 3) {
    if (pixels[i] > 180 && pixels[i + 1] < 100 && pixels[i + 2] < 150) red++;
    if (pixels[i] < 80 && pixels[i + 1] < 120 && pixels[i + 2] > 160) blue++;
  }
  return { red, blue };
}

async function verify(cdp, documentId, requests) {
  const { cursor } = await run('logs', '--source', 'renderer');
  await run('open', documentId);
  await run('wait', '--selector', '.canvas-stage canvas', '--state', 'visible');
  await run('wait', '--settle');
  const [x, y] = await evaluate(cdp, `(() => {
    const box = document.querySelector('.canvas-stage canvas').getBoundingClientRect();
    return [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)];
  })()`);
  const card = await imagePixels(await test.screen('canvas-card', '--clip', [x - 200, y - 150, 400, 300].join(',')));
  await run('dblclick', '--at', `${x},${y}`);
  await run('wait', '--expr', 'document.querySelector(".canvas-locked-reader img")?.complete');
  const reader = await imagePixels(await test.screen('canvas-reader', '--selector', '.canvas-locked-reader', '--pad', '8'));
  const errors = await run('logs', '--source', 'renderer', '--level', 'error', '--since', String(cursor));
  evidence.json('managed-images', { card, reader, requests, errors: errors.entries });
  assert.deepEqual(errors.entries, [], '首次绘制和锁定阅读时 Renderer 不应报错');
  assert.deepEqual(requests, [], '占位地址不能发起请求');
  for (const [name, pixels] of Object.entries({ card, reader })) {
    assert.ok(pixels.red > 1000 && pixels.blue > 1000, `${name} 缺少受管插图`);
  }
  return { x, y, card };
}

async function verifyResize(cdp, db, requests, { x, y, card }) {
  // 用阅读器已解析的真实正文独立排版，不把改宽逻辑自己的测量结果当作期望值。
  const expected = await evaluate(cdp, `(async () => {
    const copy = document.querySelector('.canvas-locked-reader .canvas-card-content').cloneNode(true);
    copy.style.width = '440px';
    document.querySelector('.canvas-raster-staging').append(copy);
    try {
      await Promise.all([document.fonts.ready, copy.querySelector('img').decode()]);
      return Math.ceil(copy.getBoundingClientRect().height);
    } finally { copy.remove(); }
  })()`);
  await run('press', 'Escape');
  await run('click', '--selector', '[aria-label="更多卡片操作"]');
  await run('click', 'text=解锁');
  const edge = '.canvas-card-resize-zone[data-edge="e"]';
  await run('wait', '--selector', edge, '--state', 'visible');
  const { cursor } = await run('logs', '--source', 'renderer');
  await run('drag', '--selector', edge, '--by', '120,0', '--steps', '12',
    '--sample', `document.querySelector('${edge}').getBoundingClientRect().x`, '--expect-follow', 'x');
  const query = db.prepare('SELECT element_json FROM canvas_elements');
  const saved = await waitFor(() => {
    const card = JSON.parse(query.get().element_json);
    return card.width === 440 && card;
  }, '卡片改宽落盘', 5000);
  const pixels = await imagePixels(await run('shot', '--clip', [x - 200, y - 150, 510, 360].join(',')));
  const errors = await run('logs', '--source', 'renderer', '--level', 'error', '--since', String(cursor));
  const { width, height, data: { heightMode } } = saved;
  evidence.json('resized', { width, height, heightMode, expected, pixels, requests, errors: errors.entries });
  assert.equal(heightMode, 'auto');
  assert.equal(height, expected, '横向改宽应按解码后完整正文测高');
  assert.deepEqual(requests, [], '横向改宽不能请求占位地址');
  assert.deepEqual(errors.entries, [], '横向改宽时 Renderer 不应报错');
  assert.ok(pixels.red > card.red && pixels.blue > card.blue, '拉宽后的插图应随正文区一起放大');
}

let failed;
try {
  const up = await run('up', '--size', '1400x900');
  await run('fixture', 'perf-regression');
  const db = new DatabaseSync(up.workspaceDb, { readOnly: true });
  const { id } = db.prepare("SELECT id FROM workspace_nodes WHERE type='canvas'").get();
  const { cdp } = await connectProbePage(test.name);
  try {
    const requests = [];
    cdp.onEvent(({ method, params }) => {
      if (method === 'Network.requestWillBeSent' && params.request.url.startsWith('asset:')) {
        requests.push(params.requestId);
      }
    });
    await cdp.send('Network.enable');
    assert.equal(await evaluate(cdp, `(${seed})(${JSON.stringify(id)})`), 'applied');
    const center = await evidence.check('首开卡面与锁定阅读器都显示受管插图且无请求错误', () => verify(cdp, id, requests));
    await evidence.check('自动高度文字卡横向拉宽后完整显示插图且无请求错误', () => verifyResize(cdp, db, requests, center));
  } finally {
    db.close();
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

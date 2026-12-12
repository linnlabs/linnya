import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { acceptance } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';
import { connectProbePage } from '../../development/features/desktop-probe/orchestration/probeClient.mjs';
import { evaluate } from '../../development/features/desktop-probe/infrastructure/cdpClient.mjs';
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
  image.width = 160;
  image.height = 100;
  const ctx = image.getContext('2d');
  ctx.fillStyle = '#e83669';
  ctx.fillRect(0, 0, 80, 100);
  ctx.fillStyle = '#123cdb';
  ctx.fillRect(80, 0, 80, 100);
  await call('read', { viewId });
  try {
    const { assetId } = await call('prepare-image', { bytesBase64: image.toDataURL().split(',')[1] });
    const content = { type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: '锁定文字卡 · 受管插图' }] },
      { type: 'image', attrs: { assetId, src: 'asset:' + assetId, alt: '双色样图' } },
    ] };
    const result = await call('commit', { viewId, requestId: crypto.randomUUID(), operations: [
      { op: 'addText', locked: true, x: -160, y: -115, width: 320, height: 230, content },
    ] });
    return result.results[0].status;
  } finally {
    await call('close', { viewId });
  }
}

// 两种颜色都要进入最终画面；只查 img.complete 会把已失败的图片也算成加载成功。
async function imagePixels(...target) {
  const shot = await run('shot', ...target);
  const pixels = await sharp(shot.artifacts[0].path).removeAlpha().raw().toBuffer();
  let red = 0, blue = 0;
  for (let i = 0; i < pixels.length; i += 3) {
    if (pixels[i] > 180 && pixels[i + 1] < 100 && pixels[i + 2] < 150) red++;
    if (pixels[i] < 80 && pixels[i + 1] < 120 && pixels[i + 2] > 160) blue++;
  }
  return { red, blue };
}

async function verify(cdp, documentId) {
  const requests = [];
  cdp.onEvent(({ method, params }) => {
    if (method === 'Network.requestWillBeSent' && params.request.url.startsWith('asset:')) {
      requests.push(params.requestId);
    }
  });
  await cdp.send('Network.enable');
  const { cursor } = await run('logs', '--source', 'renderer');
  await run('open', documentId);
  await run('wait', '--selector', '.canvas-stage canvas', '--state', 'visible');
  await run('wait', '--settle');
  const [x, y] = await evaluate(cdp, `(() => {
    const box = document.querySelector('.canvas-stage canvas').getBoundingClientRect();
    return [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)];
  })()`);
  const card = await imagePixels('--clip', [x - 200, y - 150, 400, 300].join(','));
  await run('dblclick', '--at', `${x},${y}`);
  await run('wait', '--expr', 'document.querySelector(".canvas-locked-reader img")?.complete');
  const reader = await imagePixels('--selector', '.canvas-locked-reader', '--pad', '8');
  const errors = await run('logs', '--source', 'renderer', '--level', 'error', '--since', String(cursor));
  evidence.json('managed-images', { card, reader, requests, errors: errors.entries });
  assert.deepEqual(errors.entries, [], '首次绘制和锁定阅读时 Renderer 不应报错');
  assert.deepEqual(requests, [], '占位地址不能发起请求');
  for (const [name, pixels] of Object.entries({ card, reader })) {
    assert.ok(pixels.red > 1000 && pixels.blue > 1000, `${name} 缺少受管插图`);
  }
}

let failed;
try {
  const up = await run('up', '--size', '1400x900');
  await run('fixture', 'perf-regression');
  const db = new DatabaseSync(up.workspaceDb, { readOnly: true });
  const { id } = db.prepare("SELECT id FROM workspace_nodes WHERE type='canvas'").get();
  db.close();
  const { cdp } = await connectProbePage(test.name);
  try {
    assert.equal(await evaluate(cdp, `(${seed})(${JSON.stringify(id)})`), 'applied');
    await evidence.check('首开卡面与锁定阅读器都显示受管插图且无请求错误', () => verify(cdp, id));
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

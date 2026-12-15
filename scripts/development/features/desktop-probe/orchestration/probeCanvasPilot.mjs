import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import sharp from 'sharp';
import { ProbeError } from '../definitions/probeContract.mjs';
import { waitFor } from '../infrastructure/cdpClient.mjs';
import { capturePage } from './probeObservation.mjs';
import { exploreCanvasFrontier } from './probeCanvasFrontier.mjs';
import { allowSyntheticImages } from './probeSyntheticImages.mjs';
export { prepareCanvasClone } from './probeCanvasSeed.mjs';

// 只读开发版页面已经用于渲染的投影。位置变化以数据库为准，不能拿拖动中的预览当作落盘结果。
const page = `document.querySelector('.linnya-canvas')?.__vueParentComponent?.setupState`;
function canvasActions(run, db, ids) {
  const query = db.prepare('SELECT element_json FROM canvas_elements WHERE node_id = ? ORDER BY element_id');
  const elements = key => query.all(ids[key]).map(row => JSON.parse(row.element_json));
  const document = id => db.prepare('SELECT id, name, type, deleted_at FROM workspace_nodes WHERE id = ?').get(id);
  const element = (key, id) => elements(key).find(item => item.id === id);
  const view = expression => run.evaluate(`(v => ${expression})(${page})`);
  const ready = key => waitFor(() => view(`v?.surface?.session.state.snapshot.value?.documentId === ${JSON.stringify(ids[key])} &&
    v.surface.readPresentationStats().status.phase === 'ready' && !v.surface.readPresentationStats().cameraTransition`), '画布会话及相机', 10000);
  const open = async (key, label) => {
    run.setSurface(label);
    await run.openDocument(ids[key], label);
    await ready(key);
    await run.checkpoint(label);
  };
  const point = async (id, x = 0.5, y = 0.5) => {
    const box = await view(`(() => {
      const rect = v.stage.getBoundingClientRect();
      const { x, y, zoom } = v.camera;
      const c = v.elements.find(item => item.id === ${JSON.stringify(id)});
      if (!c) return null;
      return [rect.left + x + (c.x + c.width * ${x}) * zoom, rect.top + y + (c.y + c.height * ${y}) * zoom];
    })()`);
    if (!box) throw new ProbeError('NOT_FOUND', `当前画布找不到 ${id}`);
    return { point: box };
  };
  const click = (label, selector, options) => run.action(label, 'click', selector ? { selector } : { name: label, role: 'button' }, options);
  const button = label => click(label, `.linnya-canvas button[aria-label="${label}"]`);
  const option = value => click(`选择 ${value}`, `[data-linnya-probe-menu-option="${value}"]`);
  const key = (key, label = key) => run.action(label, 'press', undefined, { key });
  const pick = async (id, label, command = 'click') => run.action(label, command, await point(id));
  const searchFocus = async label => {
    const focus = await run.evaluate('document.activeElement.tagName');
    await key('Meta+f', `${label}后直接按 ⌘F`);
    const searched = await run.evaluate(`!!document.querySelector('.canvas-search-panel input:focus')`);
    run.check('focus-shortcut', label, focus !== 'BODY' && searched, { focus, searched });
    if (searched) await key('Escape');
  };
  return { run, document, ready, open, elements, element, view, point, pick, key, click, button, option, searchFocus };
}

async function unchangedText({ run, open, pick, key, element, searchFocus }) {
  await open('close', '冷启动首次编辑');
  const before = element('close', 'c1');
  await pick('c1', '双击已有文字卡，不输入', 'dblclick');
  await run.match(`document.activeElement.isContentEditable && document.activeElement.innerText.includes('北岸观测原文')`, '编辑器装入原正文');
  await key('Escape', '不修改直接退出');
  await searchFocus('退出文字编辑');
  await open('map', '切走使草稿落盘');
  await open('close', '重开后复核正文');
  const after = element('close', 'c1');
  run.check('round-trip', '未修改的正文和修订号保持原样', isDeepStrictEqual(before, after), { before, after });
}

async function dragDetail({ run, open, view, pick, element, point, key }) {
  await open('close', '近景文档卡');
  await pick('c2', '单选 Markdown 文档卡');
  await run.match(`!!document.querySelector('.canvas-document-detail-ready')`, '近景只读详情');
  const from = await point('c2', 0.42, 0.55);
  await run.match(`!!document.elementFromPoint(...${JSON.stringify(from.point)}).closest('.canvas-document-detail-body')`, '正文位于指针下');
  const zoom = await view('v.camera.zoom');
  const position = () => { const { x, y } = element('close', 'c2'); return [x, y]; };
  const before = position();
  const by = [-58, 67];
  const drag = await run.action('按住文档详情向左下拖动', 'drag', from, {
    by, steps: 12, sample: `document.querySelector('.canvas-document-detail')?.getBoundingClientRect().x`,
  });
  const after = position();
  const moved = by.every((delta, i) => Math.abs((after[i] - before[i]) * zoom - delta) <= 8);
  run.check('business-assertion', '近景从只读正文拖卡并落盘', moved, { zoom, from, by, before, after });
  run.verify(drag, moved);
  // 拖动本身失败时没有新增的撤销步骤，不能把后续快捷键也算成产品故障。
  if (!moved) return;
  const focus = await run.evaluate('document.activeElement.tagName');
  await key('Meta+z');
  const undone = position();
  run.check('focus-shortcut', '拖卡后立即撤销', focus === 'CANVAS' && isDeepStrictEqual(before, undone), { focus, before, undone });
  await key('Meta+Shift+z');
  const redone = position();
  run.check('undo-redo', '文档卡原位往返', isDeepStrictEqual(after, redone) && isDeepStrictEqual(before, undone), { before, after, undone, redone });
}

async function reviewChanges({ run, open, elements, click, key }) {
  await open('agent', '命令行改动审阅');
  await click('从改动标记定位', '.canvas-review-indicator-dot');
  await click('展开审阅', '.canvas-agent-review-summary');
  const before = elements('agent').map(card => card.id);
  const withdraw = await click('撤回本组');
  const focus = await run.evaluate('document.activeElement.tagName');
  const withdrawn = elements('agent').length;
  const notice = await run.evaluate(`document.querySelector('.canvas-review-withdrawal')?.innerText`);
  run.check('business-assertion', '撤回整组移除两张新卡', before.length === 2 && !withdrawn && Boolean(notice), { before, withdrawn, notice });
  run.verify(withdraw, before.length === 2 && !withdrawn);
  await key('Meta+z', '不点画布，立即撤销撤回');
  const restored = elements('agent').map(card => card.id);
  const undo = isDeepStrictEqual(restored, before) && !withdrawn;
  run.check('focus-shortcut', '撤回后焦点与 ⌘Z', focus === 'CANVAS' && undo, { focus, restored });
  if (undo) {
    const stale = await run.evaluate(`!!document.querySelector('.canvas-review-withdrawal') || document.querySelector('.canvas-agent-review')?.innerText.includes('重做撤回')`);
    run.check('undo-redo', '撤销后旧撤回结果消失', !stale, { stale, restored });
  }
}

async function saveDocument({ run, open, document, element, click, button, option, pick, searchFocus }) {
  await open('map', '文字卡保存为文档');
  const original = element('map', 'c3');
  await pick('c3', '选择分区中的文字卡');
  await button('更多卡片操作');
  await option('save-as-document');
  await run.fill('填写新文档名', { selector: '.canvas-conversion-panel input' }, '河口观测');
  const save = await click('保存为文档', '.canvas-conversion-actions button:last-child');
  const saved = element('map', 'c3');
  const node = saved.type === 'document' && document(saved.data.documentId);
  const converted = saved.type === 'document' && node?.name === '河口观测' && node.type === 'document' && node.deleted_at === null && original.parentId === saved.parentId && original.x === saved.x && original.y === saved.y;
  run.check('business-assertion', '原位换卡并写入文档', converted, { original, saved, node });
  run.verify(save, converted);
  if (!converted) return;
  await click('撤销转换', '.canvas-status-item button');
  const restored = element('map', 'c3');
  const retained = document(node.id);
  run.check('undo-redo', '撤销恢复卡片且文档仍在', isDeepStrictEqual(restored.data, original.data) && retained?.deleted_at === null, { restored, retained });
  await click('删除文档');
  await click('删除');
  await searchFocus('确认删除文档');
  const removed = document(node.id);
  run.check('business-assertion', '确认后新文档进入回收站', Boolean(removed?.deleted_at), { removed });
}

// WebGL 的默认缓冲区在合成后会清空。读取 CDP 的最终画面，避免 readPixels 把全黑帧当成卡面。
async function checkImage({ run, open, point, pick, button }, cdp) {
  await open('media', '受管图片与锁定阅读器');
  const { point: [x, y] } = await point('c1');
  const countBands = async () => {
    const { buffer } = await capturePage(cdp, { clip: [x - 70, y - 48, 140, 84] });
    const data = await sharp(buffer).removeAlpha().raw().toBuffer();
    let blue = 0, cyan = 0;
    for (let i = 0; i < data.length; i += 3) {
      if (Math.abs(data[i] - 51) < 6 && Math.abs(data[i + 2] - 138) < 6) blue++;
      if (Math.abs(data[i] - 114) < 6 && Math.abs(data[i + 1] - 184) < 6) cyan++;
    }
    return { blue, cyan };
  };
  const pixels = await countBands();
  run.check('pixels', '图片卡含合成色带', pixels.blue > 100 && pixels.cyan > 100, pixels);
  await pick('c2', '双击锁定的长卡', 'dblclick');
  await run.match(`document.querySelector('.canvas-locked-reader img')?.naturalWidth > 0`, '锁定阅读器载入图片');
  await run.action('向下阅读长卡', 'scroll', { selector: '.canvas-locked-reader' }, { dx: 0, dy: 440 });
  await button('复制全文');
  await button('关闭阅读视图');
}

async function exerciseCanvasWheel({ run, open, click, view, key }, enable) {
  await open('dense', '连续滚轮与偏好提示');
  const pivot = await view('(() => { const r = v.stage.getBoundingClientRect(); return [r.left+r.width/2,r.top+r.height/2] })()');
  await run.wheelBurst('连续滚轮三格', { point: pivot }, 60, 3);
  await click(enable ? '改为滚轮缩放' : '保持平移');
  const before = await view('v.camera.zoom');
  await run.action('再次滚动', 'scroll', { point: pivot }, { dx: 0, dy: -100 });
  const after = await view('v.camera.zoom');
  run.check('business-assertion', '按用户选择处理普通滚轮', enable ? after > before : after === before, { enable, before, after });
  await key('Meta+1');
}

export async function runCanvasPilot({ run, seed, session, cdp, regression, frontier, inventory, check }) {
  const db = new DatabaseSync(session.workspaceDb, { readOnly: true });
  try {
    await allowSyntheticImages(cdp, session.root, 'canvas-sample.png');
    const canvas = canvasActions(run, db, seed.canvas);
    if (!regression) {
      return await exploreCanvasFrontier(canvas, { check, seed, frontier, inventory, session, enableWheel: () => exerciseCanvasWheel(canvas, true) });
    }
    await check('未修改退出', () => unchangedText(canvas));
    await check('近景拖卡', () => dragDetail(canvas));
    await check('撤回与撤销', () => reviewChanges(canvas));
    await check('保存为文档与撤销', () => saveDocument(canvas));
    await check('图片实绘与阅读', () => checkImage(canvas, cdp));
    await check('滚轮保持平移', () => exerciseCanvasWheel(canvas, false));
  } finally { db.close(); }
}

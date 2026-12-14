import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProbeError } from '../definitions/probeContract.mjs';
import { waitFor } from '../infrastructure/cdpClient.mjs';
import { bandPngBytes } from './probeSlidesSeed.mjs';

const stores = 'document.querySelector("#app").__vue_app__.config.globalProperties.$pinia._s';
const thumbnail = page => `.deck-navigator [draggable=true][aria-label="第 ${page} 页"]`;
export const idlePointer = '.slides-editing-command-bar__status';

// 画布元素不在 DOM 里。按当前页 RenderModel 的英寸盒子和画布实际位置换算可信点击的落点，点击本身仍走真实指针输入。
export function slidesElementPoint(run, { kind, text, last = false, at = [0.5, 0.5] }) {
  return run.evaluate(`(() => {
    const render = ${stores}.get('slides-render');
    const canvas = document.querySelector('.konvajs-content')?.getBoundingClientRect();
    if (!canvas || !render.currentSlideRender) return null;
    const scale = canvas.width / render.renderModel.slideSize.width;
    const matches = render.currentSlideRender.elements.filter(node => node.kind === ${JSON.stringify(kind)} &&
      ${text ? `JSON.stringify(node.paragraphs ?? node.innerText ?? '').includes(${JSON.stringify(text)})` : 'true'});
    const element = matches${last ? '.at(-1)' : '[0]'};
    if (!element) return null;
    const { x, y, w, h } = element.box;
    // 探索可能把文字放大到远超页面，盒子中心落到舞台外。纵向最多取到盒子顶部往下 0.3 英寸，仍点在元素上。
    return [canvas.x + (x + w * ${at[0]}) * scale, canvas.y + (y + Math.min(h * ${at[1]}, 0.3)) * scale];
  })()`);
}

export async function selectSlidesElement(run, label, target, command = 'click') {
  const point = await slidesElementPoint(run, target);
  if (!point) throw new ProbeError('NOT_FOUND', `当前页没有 ${target.kind} ${target.text ?? ''}`);
  return run.action(label, command, { point }, { retains: true });
}

const until = (run, expression, description, timeout = 8000) => waitFor(() => run.evaluate(expression), description, timeout);

export function openSlide(run, page) {
  return run.action(`切到第 ${page} 页`, 'click', { selector: thumbnail(page) }, { retains: true });
}

// 同一副本里前面的入口可能已经调换页序或删页，按元素内容找页，而不是固定页码。
export async function openSlideWith(run, { kind, text }) {
  const index = await run.evaluate(`${stores}.get('slides-render').renderModel?.slides.findIndex(slide => slide.elements.some(node =>
    node.kind === ${JSON.stringify(kind)} && ${text ? `JSON.stringify(node.paragraphs ?? node.innerText ?? '').includes(${JSON.stringify(text)})` : 'true'}))`);
  if (index === undefined || index < 0) throw new ProbeError('NOT_FOUND', `文稿里已没有 ${kind} ${text ?? ''}`);
  return openSlide(run, index + 1);
}

const pageTitles = run => run.evaluate(`${stores}.get('slides-render').renderModel?.slides.map(slide =>
  slide.elements.find(node => node.kind === 'text')?.paragraphs?.[0]?.runs?.[0]?.text ?? '')`);
const canvasDigest = run => run.evaluate(`(() => {
  let hash = 2166136261;
  for (const canvas of document.querySelectorAll('.konva-slide-stage canvas')) {
    const pixels = new Uint32Array(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.buffer);
    for (let index = 0; index < pixels.length; index += 3) hash = Math.imul(hash ^ pixels[index], 16777619);
  }
  return (hash >>> 0).toString(16);
})()`);
// 保存在后台排队，回执后整页原子替换。命令条的“正在保存”有意延迟显示，直接等提交队列清空、
// 状态为“已保存”且画面连续两次一致，再读取结果。
async function settled(run, description) {
  await until(run, `(() => {
    const manual = ${stores}.get('slides-manual-submission');
    return ${stores}.get('slides')?.deckLoading === false && manual.submission.phase === 'idle' && manual.queue.length === 0 &&
      manual.pendingPresentationRevision === null && document.querySelector('${idlePointer}')?.innerText === '已保存';
  })()`, description);
  let previous = await canvasDigest(run);
  for (let attempt = 0; attempt < 10; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 150));
    const current = await canvasDigest(run);
    if (current === previous) return current;
    previous = current;
  }
  return previous;
}

// HTML 文件框不经过 Electron dialog。整个分叉都由 CDP 接管，只交回写进实例目录的合成 PNG，系统不弹窗。
export async function allowSyntheticImages(cdp, root) {
  const file = join(root, 'slides-sample.png');
  writeFileSync(file, bandPngBytes(), { mode: 0o600 });
  cdp.onEvent(({ method, params }) => {
    if (method === 'Page.fileChooserOpened') void cdp.send('DOM.setFileInputFiles', { files: [file], backendNodeId: params.backendNodeId });
  });
  await cdp.send('Page.enable');
  await cdp.send('Page.setInterceptFileChooserDialog', { enabled: true });
}

export async function runSlidesPilot(run, seed) {
  const ids = seed.slides;
  // 用户报告过：拖到末页之后，指针越过插入线再松开就放不下。放置区应覆盖整条列表，按指针位置求落点。
  await run.openDocument(ids.order, '页面顺序');
  await until(run, `document.querySelectorAll('.deck-navigator [draggable=true]').length === 3`, '三页缩略图');
  const before = await pageTitles(run);
  const beyond = await run.evaluate(`(() => {
    const last = document.querySelector('${thumbnail(3)}').getBoundingClientRect();
    return [last.right + 28, last.top + last.height / 2];
  })()`);
  const dragged = await run.dragTo('把第 1 页拖到末页之后的留白', { selector: thumbnail(1) }, { point: beyond });
  let after = before;
  try {
    await until(run, `${stores}.get('slides-render').renderModel?.slides[2]?.elements.some(node =>
      node.paragraphs?.[0]?.runs?.[0]?.text === ${JSON.stringify(before[0])})`, '首页移到末尾');
  } catch (error) {
    if (error.code !== 'TIMEOUT') throw error;
  } finally {
    after = await pageTitles(run);
  }
  const moved = JSON.stringify(after) === JSON.stringify([...before.slice(1), before[0]]);
  run.check('business-assertion', '缩略图拖到末页之后的留白也能放到最后', moved, { before, after, drop: beyond });
  run.verify(dragged, moved);

  // 用户报告过：加粗和斜体改了却看不出。单字面字体的加粗依赖浏览器合成，画面必须变化，撤销后回到原样。
  await run.openDocument(ids.emphasis, '强调样式');
  await selectSlidesElement(run, '选中单字面字体的标题', { kind: 'text', text: 'Tide Notes' });
  await run.action('移开指针', 'hover', { selector: idlePointer });
  const original = await settled(run, '选中后画面稳定');
  const bold = await run.action('加粗', 'click', { selector: '.slides-element-property-toolbar [data-property=bold]' });
  await run.action('移开指针', 'hover', { selector: idlePointer });
  const emphasized = await settled(run, '加粗保存');
  run.check('business-assertion', '加粗后画布中的标题变化', emphasized !== original, { original, emphasized });
  run.verify(bold, emphasized !== original);
  await run.action('撤销加粗', 'click', { selector: '.slides-editing-command-bar [data-command=undo]' });
  await run.action('移开指针', 'hover', { selector: idlePointer });
  const restored = await settled(run, '撤销保存');
  run.check('undo-restoration', '撤销加粗后画布回到原样', restored === original, { original, restored });
}

export async function exerciseSlidesChecks(run, seed, check) {
  const ids = seed.slides;
  const press = key => run.action(key, 'press', undefined, { key, closing: key === 'Escape' });
  await check('新建空白页与撤销', async () => {
    await run.openDocument(ids.deck, '潮位汇报');
    await until(run, `${stores}.get('slides')?.slideCount === 7`, '七页文稿');
    const insert = await run.action('新建空白幻灯片', 'click', { selector: '.deck-navigator__insert' });
    const added = await until(run, `${stores}.get('slides')?.slideCount === 8`, '第八页');
    run.verify(insert, Boolean(added));
    await settled(run, '新建保存');
    await run.action('撤销新建', 'click', { selector: '.slides-editing-command-bar [data-command=undo]' });
    await settled(run, '撤销保存');
    const count = await run.evaluate(`${stores}.get('slides')?.slideCount`);
    run.check('undo-restoration', '撤销新建空白页后回到七页', count === 7, { count });
  });
  await check('缩放档位往返', async () => {
    const stage = () => run.evaluate(`(() => {
      const { x, y, width, height } = document.querySelector('.konvajs-content').getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    })()`);
    const fit = await stage();
    await run.action('打开缩放菜单', 'click', { selector: '.stage-zoom-controls__menu' });
    await run.action('选择 200%', 'click', { selector: '[data-linnya-probe-menu-option="200"]' });
    const zoomed = await stage();
    run.check('business-assertion', '200% 时画布宽于适应窗口', zoomed[2] > fit[2], { fit, zoomed });
    await run.action('再次打开缩放菜单', 'click', { selector: '.stage-zoom-controls__menu' });
    await run.action('适应窗口', 'click', { selector: '[data-linnya-probe-menu-option="fit"]' });
    const back = await stage();
    run.check('round-trip', '回到适应窗口后画布位置复原', JSON.stringify(back) === JSON.stringify(fit), { fit, back });
  });
  await check('属性浮条留在舞台内', async () => {
    await openSlide(run, 2);
    await selectSlidesElement(run, '选中右侧的星形', { kind: 'shape', last: true });
    const placement = await run.evaluate(`(() => {
      const box = node => node?.getBoundingClientRect().toJSON();
      return { toolbar: box(document.querySelector('.slides-element-property-toolbar')),
        stage: box(document.querySelector('.slide-stage')), commands: box(document.querySelector('.slides-editing-command-bar')) };
    })()`);
    const { toolbar, stage, commands } = placement;
    const inside = toolbar && toolbar.left >= stage.left - 1 && toolbar.right <= stage.right + 1 && toolbar.bottom <= stage.bottom + 1;
    const clear = toolbar && (toolbar.top >= commands.bottom || toolbar.bottom <= commands.top ||
      toolbar.left >= commands.right || toolbar.right <= commands.left);
    run.check('geometry', '属性浮条不越出舞台也不压住命令条', Boolean(inside && clear), placement);
    // 浮条不是弹层，Esc 取消选中后层数不变，不按关闭弹层的标准判定。
    await run.action('Esc 取消选中', 'press', undefined, { key: 'Escape' });
  });
  await check('插入合成图片', async () => {
    const count = () => run.evaluate(`${stores}.get('slides-render').currentSlideRender?.elements.filter(node => node.kind === 'image').length`);
    await openSlide(run, 1);
    const before = await count();
    const inserted = await run.action('插入图片', 'click', { selector: '.slides-editing-command-bar [data-insert=image]' });
    await settled(run, '图片保存');
    const after = await count();
    run.check('business-assertion', '文件选择后当前页多一张图片', after === before + 1, { before, after });
    run.verify(inserted, after === before + 1);
  });
  await check('导出弹窗往返', async () => {
    const open = async value => {
      await run.action('打开文档更多菜单', 'click', { selector: '.app-header-right [aria-label=更多菜单]' });
      return run.action(`选择 ${value}`, 'click', { selector: `[data-linnya-probe-menu-option="${value}"]` });
    };
    await open('export-pptx');
    const first = await run.checkpoint('PPTX 导出弹窗', { within: '[role=dialog]' });
    await press('Escape');
    await open('export-pptx');
    run.compare('round-trip', '重开 PPTX 导出弹窗', first, await run.checkpoint('重开 PPTX 导出弹窗', { within: '[role=dialog]' }));
    const exported = await run.action('确认导出', 'click', { selector: '[role=dialog] .linnya-ui-button--primary' });
    const effects = run.actions.at(-1).effects.map(effect => effect.method);
    const asked = effects.some(name => /showSaveDialog/u.test(String(name)));
    run.check('business-assertion', '导出向系统请求保存位置，取消后不写文件', asked, { effects });
    run.verify(exported, asked);
  });
}

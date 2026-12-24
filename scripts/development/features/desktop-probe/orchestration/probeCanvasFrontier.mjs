import { isDeepStrictEqual } from 'node:util';
import { requestCanvasDeletes } from './probeCanvasSeed.mjs';
import { resolveModifierKeys } from '../functions/probeKeys.mjs';
import { frontierCandidates } from '../functions/explorerFrontier.mjs';

const menuItem = value => `[data-linnya-probe-menu-option="${value}"]`;
const shiftPick = async ({ run, point }, id) => run.action(`Shift 追加 ${id}`, 'drag', await point(id), {
  by: [0, 0], steps: 1, modifiers: resolveModifierKeys('Shift'),
});
const hoverMenu = (run, value) => run.action(`展开${value}子菜单`, 'hover', { selector: menuItem(value) });
const context = (run, label, target) => run.action(`右键${label}`, 'click', target, { button: 'right' });
const type = (run, text) => run.action(`输入 ${text}`, 'type', undefined, { text });

// 只从实际打开的菜单收集选项。每项执行后重找菜单，避免沿用关闭前的 DOM 或把文档、标签等动态参数当作命令。
async function traverseChoices(canvas, trigger, area, { catalog, frontier, check }, afterChoice) {
  const { run } = canvas;
  const read = async () => {
    const state = await trigger();
    return [...frontierCandidates(state.after, 'canvas', catalog).values()].filter(item => item.operation === 'click' &&
      item.entry.menuArea === `canvas-${area}` && item.ids.some(id => catalog.has(id)));
  };
  const choices = await read();
  for (const [index, initial] of choices.entries()) {
    const value = initial.entry.menuValue;
    await check(`${area} 菜单 ${value}`, async () => {
      const choice = !index ? initial : (await read()).find(item => item.entry.menuValue === value);
      if (!choice || choice.blocked) {
        frontier.blocked.push({ ids: initial.ids, reason: choice?.blocked ?? 'no-longer-visible' });
        await canvas.key('Escape');
        return;
      }
      const label = `${area} · ${choice.entry.name || value}`;
      const result = await run.action(label, 'click', { entry: choice.entry });
      frontier.attempts.push({ label, ids: choice.ids, action: run.actions.length - 1 });
      await afterChoice(value, result);
    });
  }
}

async function textAndFiles({ run, open, button, click, key, elements, pick }, seed) {
  await open('blank', '顶部命令条与新卡');
  await click('收起对话，展开画布', '[aria-label="展开或收起右侧栏"]');
  await button('新建文字卡');
  await run.match('document.activeElement.isContentEditable', '文字卡可输入');
  await type(run, '海岸线速记');
  await key('Escape');
  await pick('c1', '选中速记');
  await button('编辑或打开');
  await click('在正文内放置光标', '.canvas-editor-overlay [contenteditable=true]', { retains: true });
  await key('Meta+a');
  await type(run, '海岸线第二稿');
  await key('Escape');
  const saved = () => elements('blank')[0].data.content;
  const edited = saved();
  await button('撤销');
  const undone = saved();
  await button('重做');
  const redone = saved();
  run.check('undo-redo', '文字编辑一次撤销重做', JSON.stringify(undone).includes('海岸线速记') &&
    JSON.stringify(edited).includes('第二稿') && isDeepStrictEqual(edited, redone), { edited, undone, redone });
  await button('添加文档');
  await run.fill('查找北岸文档', { selector: '.canvas-document-picker input' }, '北岸');
  await run.match(`document.querySelector('.canvas-document-picker .canvas-panel-row')?.innerText.includes('北岸')`, '文档候选');
  await click('选择北岸记录', '.canvas-document-picker .canvas-panel-row');
  await button('添加图片');
  await run.match(`document.querySelector('.linnya-canvas').__vueParentComponent.setupState.elements.some(item => item.type === 'image')`, '图片卡提交');
  await button('新建分区');
  await run.fill('分区命名', { selector: 'input[aria-label="分区标题"]' }, '采样范围');
  await key('Enter');
  await open('map', '离开新建练习');
  await open('blank', '重开检查各类新卡');
  const cards = elements('blank');
  run.check('round-trip', '新卡内容与引用重开不变', cards.length === 4 && cards.some(c => c.data.documentId === seed.canvas.note) &&
    cards.some(c => c.data.assetId) && cards.some(c => c.data.title === '采样范围') && isDeepStrictEqual(saved(), edited), { cards });
}

async function searchAndMinimap({ run, open, button, click, option, view, key }) {
  await open('map', '搜索、小地图与快捷键');
  await button('搜索画布');
  await run.fill('搜索不存在的内容', { selector: '.canvas-search-panel input' }, '不存在的岛屿');
  await run.fill('搜索两岸', { selector: '.canvas-search-panel input' }, '岸');
  await key('Enter');
  await key('Shift+Enter');
  await click('点选搜索结果', '.canvas-search-panel .canvas-panel-row');
  const matches = await view('v.selection');
  run.check('business-assertion', '搜索定位北岸或南岸', matches.some(id => ['c1', 'c2'].includes(id)), { matches });
  await click('关闭搜索框', '.canvas-search-panel .canvas-panel-header button');
  await button('小地图');
  await run.action('拖动小地图平移', 'drag', { selector: '.canvas-minimap-map' }, { by: [35, 10] });
  await button('跳转至分区');
  await option('c5');
  await button('返回原视角');
  await button('小地图');
  await button('快捷键');
  await key('Escape');
}

async function media({ run, open, pick, click, button, key, element }) {
  await open('media', '图片属性、图注与替代文本');
  await pick('c1', '选中图片卡');
  await button('编辑图片');
  await key('Escape');
  await button('编辑图片');
  await run.action('拖出裁剪范围', 'drag', { selector: '.canvas-image-crop-source' }, { by: [95, 43] });
  await click('恢复完整原图');
  await click('替换图片');
  await run.action('拖动裁剪左边距', 'drag', { selector: 'input[aria-label="裁剪左边"]' }, { by: [20, 0] });
  await run.fill('修改图注', { selector: '.canvas-image-edit-fields label:nth-last-of-type(2) input' }, '海岸分区');
  await run.fill('修改替代文本', { selector: '.canvas-image-edit-fields label:last-of-type input' }, '观测带');
  const image = await click('应用到卡片');
  const data = element('media', 'c1').data;
  const changed = data.alt === '观测带' && data.caption === '海岸分区' && data.crop?.x > 0;
  run.check('business-assertion', '裁剪和图注一并落盘', changed, data);
  run.verify(image, changed);
  await pick('c1', '双击预览大图', 'dblclick');
  await key('Escape');
  await pick('c3', '双击表格与公式卡', 'dblclick');
  await run.match('document.activeElement.isContentEditable', '表格卡进入编辑');
  await key('Escape');
  await pick('c4', '选择演示稿卡');
  await pick('c5', '选择失效文档卡');
  await pick('c2', '选择长卡');
  await button('阅读与复制内容');
  await key('Escape');
}

async function readonly({ run, open, pick, button, key, elements, view }) {
  await open('readonly', '未知卡片隔离与只读提示');
  const before = elements('readonly');
  const notice = await view('v.surface.integrityNotice.value');
  const visible = await view('v.elements.map(e => e.id)');
  await pick('c1', '只读选择可用卡');
  await key('Backspace');
  await key('Meta+d');
  const after = elements('readonly');
  const disabled = await run.evaluate(`document.querySelector('[aria-label="新建文字卡"]').disabled`);
  run.check('business-assertion', '隔离坏行并阻止按钮和键盘改写', disabled && notice?.includes('只读') && visible.length === 1 &&
    before.length === 2 && isDeepStrictEqual(before, after), { notice, disabled, visible, before, after });
  await button('搜索画布');
  await key('Escape');
}

async function fileTree({ run, open, click, elements, key, view }, seed) {
  await open('blank', '从项目文件拖入');
  await click('打开合成项目', '.project-row button[aria-label="打开项目"]');
  await click('项目文件', '.project-nav-tabs [data-option-value="files"]');
  await run.match('!!document.querySelector(".file-tree-view .tree-item")', '文件树');
  await open('blank', '项目文件与当前画布');
  const to = { point: await view('(() => {const b=v.stage.getBoundingClientRect();return [b.right-125,b.top+230]})()') };
  const before = elements('blank');
  for (const title of ['资料', '新建练习', '测站简报']) {
    // 拖动过程中只有目录类型可辨认，是否拖入自己要在松手后才知道。
    const selector = title === '资料' ? '.canvas-drop-refusal' : '.canvas-drop-ghost';
    await run.dragTo(`拖入${title}`, await run.treeItem(title), to, {
      verifyHover: () => run.evaluate(`Boolean(document.querySelector('${selector}')?.offsetWidth)`),
    });
  }
  const after = elements('blank');
  run.check('business-assertion', '只接收文件树中的其他文档', after.length === before.length + 1 &&
    after.some(c => c.data?.documentId === seed.canvas.slides), { count: after.length - before.length, last: after.at(-1) });
  await click('新建', '.project-nav-create-button');
  await click('新建画布', '.project-create-menu-wrapper [data-linnya-probe-menu-option="canvas"]');
  await key('Enter');
  const id = await view('v?.surface?.session.state.snapshot.value?.documentId');
  run.check('business-assertion', '新建独立空画布', Boolean(id && !Object.values(seed.canvas).includes(id) && !(await view('v.elements.length'))), { id });
}

async function sections(canvas) {
  const { run, open, point, element, key } = canvas;
  await open('map', '分区与成员');
  await run.action('双击分区标题', 'dblclick', await point('c5', 0.25, 0.08));
  await run.fill('改名为近岸', { selector: 'input[aria-label="分区标题"]' }, '近岸');
  await key('Enter');
  const before = element('map', 'c3');
  await run.action('拖标题移动整个分区', 'drag', await point('c5', 0.25, 0.08), { by: [-55, 38] });
  const after = element('map', 'c3');
  run.check('business-assertion', '分区改名并带动成员', element('map', 'c5').data.title === '近岸' &&
    after.parentId === 'c5' && after.x < before.x && after.y > before.y, { before, after });
  await run.action('将成员拖出分区', 'drag', await point('c3'), { by: [0, 170] });
  const outside = element('map', 'c3');
  await key('Meta+z');
  run.check('undo-redo', '拖出解除归属，撤销还原', outside.parentId === null && element('map', 'c3').parentId === 'c5', { outside });
}

async function connect(canvas) {
  const { run, open, point, pick, elements, button, key } = canvas;
  await open('map', '锚点与多选连线');
  await pick('c2', '选中南岸站');
  await run.action('从下侧锚点拖到风向标', 'drag', { selector: '[aria-label="从卡片下侧新建或连线"]' }, { to: await point('c4') });
  const edges = () => elements('map').filter(c => c.type === 'edge');
  const created = edges();
  run.check('business-assertion', '松手保存新线及端点', created.some(c => c.from.cardId === 'c2' && c.to.cardId === 'c4'), { created });
  await key('Escape');
  await pick('c1', '选择北岸');
  await shiftPick(canvas, 'c3');
  await button('连接两张卡');
  const connected = edges();
  run.check('business-assertion', '两卡浮条连接', connected.length === created.length + 1, { connected });
}

// 种子线的两端同高且正对；仅在该线仍连着这两张卡时取中点，弯线切换方向也保持同一条水平轴。
async function edgePoint({ point }) {
  const { point: left } = await point('c1', 1, 0.5);
  const { point: right } = await point('c2', 0, 0.5);
  return { point: left.map((value, i) => (value + right[i]) / 2) };
}
async function lineTools(canvas, options) {
  const { run, open, button, key, click, option, element } = canvas;
  await open('map', '连线浮条与标签');
  await run.action('点击潮流方向标签', 'click', await edgePoint(canvas));
  await button('编辑连线标签');
  const text = '涨潮时从北岸到南岸，记录潮水方向和流速，复核两岸观测站的读数。';
  await run.fill('修改连线标签', { selector: 'input[aria-label="连线标签"]' }, text);
  await key('Enter');
  const label = element('map', 'e1').label;
  run.check('business-assertion', '边标签落盘', label === text, { label });
  await run.action('悬停截断的连线标签', 'hover', await edgePoint(canvas));
  await click('查看完整连线标签', '.canvas-line-label-preview', { retains: true });
  await key('Escape');
  await button('连线颜色');
  await click('绿色线', '.canvas-color-palette [aria-label="绿"]');
  await traverseChoices(canvas, () => button('连线样式'), 'edge', options, async value => {
    const [field, expected] = value.split(':');
    const saved = element('map', 'e1')[field];
    run.check('business-assertion', `连线样式 ${value}`, saved === expected, { saved });
  });
  for (const value of ['lock', 'lock', 'reverse', 'from', 'to']) {
    await button('更多连线操作');
    await option(value);
    if (value === 'from' || value === 'to') {
      await button('返回原视角');
      await run.action('重新选中线', 'click', await edgePoint(canvas), { retains: true });
    }
  }
}
async function edgeContext(canvas) {
  const { run, open, option, key, button, point } = canvas;
  await open('map', '连线右键菜单与端点');
  const right = async () => context(run, '线标签', await edgePoint(canvas));
  for (const [group, values] of [['方向', ['direction-none', 'direction-both', 'direction-forward']],
    ['线形', ['shape-curve', 'shape-straight', 'pattern-dashed', 'pattern-solid']]]) {
    for (const item of values) {
      await right();
      await hoverMenu(run, group);
      await option(item);
    }
  }
  for (const item of ['label', 'reverse', 'jump-from', 'jump-to', 'delete']) {
    await right();
    await option(item);
    if (item === 'label') await key('Escape');
    if (item.startsWith('jump-')) await button('返回原视角');
  }
  await button('撤销');
  await run.action('重新选择恢复的线', 'click', await edgePoint(canvas), { retains: true });
  for (const end of ['起点', '终点']) {
    await button('跳转至' + end);
    await button('返回原视角');
    await run.action('回到连线', 'click', await edgePoint(canvas), { retains: true });
  }
  // 改端点后线的中点会移动，沿用当前选择继续拖另一个端点。
  for (const end of ['起点', '终点']) {
    await run.action(`拖动${end}`, 'drag', { selector: `[aria-label="移动连线${end}"]` }, { to: await point(end === '起点' ? 'c4' : 'c3') });
  }
  const moved = canvas.element('map', 'e1');
  run.check('business-assertion', '拖动两端后连线指向新卡', moved.from.cardId === 'c4' && moved.to.cardId === 'c3', { moved });
  await button('删除连线');
}

async function cardTools(canvas) {
  const { run, open, pick, click, key, button, option, point, element } = canvas;
  await open('map', '单卡颜色、缩放、层级、锁定');
  await pick('c1', '选择北岸站');
  await button('卡片颜色');
  await click('橙色纸面', '.canvas-color-palette [aria-label="橙"]');
  await run.action('拖动右侧改宽', 'drag', { selector: '.canvas-card-resize-zone[data-edge="e"]' }, { by: [50, 0] });
  const saved = element('map', 'c1');
  run.check('business-assertion', '单改宽仍保持自动高度', saved.color === 'orange' && saved.width > 215 && saved.data.heightMode === 'auto', { saved });
  await run.action('从右下角改为固定高度', 'drag', { selector: '.canvas-card-resize-zone[data-edge="se"]' }, { by: [10, 25] });
  for (const item of ['front', 'back', 'lock', 'lock', 'fit-selection']) {
    await button('更多卡片操作');
    if (['front', 'back'].includes(item)) await hoverMenu(run, '排列');
    await option(item);
  }
  await button('返回原视角');
  await context(run, '卡片', await point('c1'));
  await hoverMenu(run, '颜色');
  await click('改绿色', '.canvas-color-palette [aria-label="绿"]');
  await pick('c1', '选中已改色卡', 'dblclick');
  await key('Escape');
  await button('创建副本');
  await button('撤销');
}

async function alignment(canvas, options) {
  const { run, open, pick, button, view, elements, option } = canvas;
  await open('map', '多选、对齐、等距分布');
  async function trigger() {
    if ((await view('v.selection.length')) !== 3) {
      await pick('c1', '第一张');
      await shiftPick(canvas, 'c2');
      await shiftPick(canvas, 'c4');
    }
    return button('对齐与分布');
  }
  const positions = () => elements('map').filter(c => ['c1', 'c2', 'c4'].includes(c.id)).map(c => [c.x, c.y]);
  const before = positions();
  await traverseChoices(canvas, trigger, 'card', options, async value => {
    const applied = positions();
    if (!isDeepStrictEqual(applied, before)) {
      await button('撤销');
      run.check('undo-redo', `撤销 ${value} 恢复三卡位置`, isDeepStrictEqual(before, positions()), { before, applied, restored: positions() });
    }
  });
  await button('显示选中');
  await button('返回原视角');
  await button('更多卡片操作');
  await option('arrange');
  await run.checkpoint('自动排布所选');
}

async function arrange(canvas, options) {
  const { run, open, button, elements } = canvas;
  await open('dense', '120 张卡的远景和自动排布');
  const ids = elements('dense').map(item => item.id);
  await traverseChoices(canvas, () => button('自动排布'), 'layout', options, async value => {
    if (value === 'tree-keyboard') return;
    await run.match(`!document.querySelector('.linnya-canvas').__vueParentComponent.setupState.surface.layout.state.busy.value`, '排布结束');
    const cards = elements('dense');
    run.check('business-assertion', `排布 ${value} 保留全部卡且位置各异`, isDeepStrictEqual(ids, cards.map(c => c.id)) &&
      new Set(cards.map(c => [c.x, c.y].join())).size === ids.length, { size: cards.length });
  });
  await button('放大');
  await button('缩小');
  await traverseChoices(canvas, () => button('缩放比例'), 'zoom', options, async value => {
    if (value === 'shortcuts') await canvas.key('Escape');
    else if (value !== 'fit') {
      await canvas.ready('dense');
      const zoom = await canvas.view('v.camera.zoom');
      run.check('business-assertion', `相机倍率 ${value}`, Math.abs(Number(value) - zoom) < 0.001, { zoom });
    }
  });
}

async function rightClick(canvas, seed) {
  const { run, open, point, option, key, button, view, click } = canvas;
  await open('close', '卡片与空白区右键菜单');
  const blank = async () => context(run, '画布留白', { point: await view(`(() => {const r=v.stage.getBoundingClientRect();return [r.left+80,r.top+140]})()`) });
  const card = async () => context(run, '第一张文字卡', await point('c1'));
  for (const item of ['edit', 'save-as-document', 'copy']) {
    await card();
    await option(item);
    if (item === 'edit') await key('Escape');
    if (item === 'save-as-document') await click('取消另存', '.canvas-conversion-header button');
  }
  await card();
  await option('save-as-document');
  const folder = run.readNode(seed.primary.id, '资料');
  await click('选择保存位置', '.canvas-conversion-panel [aria-label=保存位置]');
  await click('选择资料文件夹', menuItem(folder.id));
  await click('取消保存', '.canvas-conversion-actions button:first-child');
  for (const item of ['paste', 'document', 'new', 'image', 'new-section', 'select-all', 'fit']) {
    await blank();
    await option(item);
    if (item === 'document') await button('关闭文档选择');
    if (item === 'new') await key('Escape');
    if (item === 'new-section') await key('Enter');
    if (['paste', 'image', 'new-section'].includes(item)) await button('撤销');
  }
  for (const item of ['duplicate', 'cut', 'section', 'delete', 'ai']) {
    await card();
    await option(item);
    if (item === 'section') await key('Enter');
    // 加入对话只放入引用，不发送。其余写操作在下一次右键前恢复，保持菜单前置一致。
    if (item !== 'ai') await button('撤销');
  }
}

async function review(canvas) {
  const { run, open, button, click, key } = canvas;
  await open('agent', '逐卡审阅与完成');
  await run.action('悬停改动圆点', 'hover', { selector: '.canvas-review-indicator-dot' });
  await click('标为已查看', '.canvas-review-popover-actions button:last-child');
  await run.action('查看另一张卡的改动', 'hover', { selector: '.canvas-review-indicator-dot' });
  await click('撤回单卡', '.canvas-review-popover-actions button:first-child');
  await key('Meta+z');
  await button('下一个改动');
  // 单卡撤回再按 ⌘Z 只恢复卡，不重新加入审阅组。仅余一项时循环导航会重新定位同一张卡。
  const only = await run.evaluate(`document.querySelector('.canvas-review-position')?.innerText.trim() === '1 / 1'`);
  const prior = await canvas.view('v.selection');
  await click('上一个改动', '.canvas-agent-review button[aria-label=上一个改动]', { retains: only });
  const current = await canvas.view('v.selection');
  run.check('business-assertion', '按组内目标数循环定位', prior.length === 1 && current.length === 1 &&
    isDeepStrictEqual(prior, current) === only, { only, prior, current });
  await click('展开改动列表', '.canvas-agent-review-summary');
  await click('定位列表第一项', '.canvas-review-target button');
  await click('查看整组');
  await click('撤回本组');
  await click('重做撤回', '.canvas-review-withdrawal button');
  await key('Escape');
  await click('完成审阅');
}

async function settings({ run, click, key, option }) {
  await click('打开设置', 'button[aria-label="设置"]');
  await click('画布设置', '[data-tab-id*="canvas"]');
  for (const [label, values] of [['卡片形状', ['paper', 'card']], ['远景显示', ['thumbnails', 'titles']]]) {
    for (const value of values) {
      await click(label, `.canvas-settings-page [aria-label="${label}"]`);
      await option(value);
    }
  }
  for (const label of ['点阵底纹', '滚轮缩放', '拖动吸附']) await click(label, `.canvas-settings-page label:has([aria-label="${label}"])`);
  await key('Escape');
  await run.checkpoint('应用画布偏好');
}

async function staleSelection(canvas) {
  const { run, open, view, pick, button, key } = canvas;
  await open('close', '撤销副本后追加选择');
  await pick('c1', '选中原卡');
  await button('创建副本');
  await button('撤销');
  const retained = await view('v.selection');
  const persisted = canvas.elements('close').map(c => c.id);
  await shiftPick(canvas, 'c2');
  const selected = await view('v.surface.selectedCards.value.map(c => c.id)');
  const label = await run.evaluate(`document.querySelector('.canvas-selection-bar')?.ariaLabel`);
  const controls = await run.evaluate(`[...document.querySelectorAll('.canvas-selection-bar button')].map(b => b.ariaLabel)`);
  run.check('undo-redo', '撤销副本再追加选择，浮条只计算仍存在的卡', selected.length === 1 && persisted.includes(selected[0]) && label === `已选 ${selected.length} 张卡片`,
    { retained, persisted, selected, label, controls });
  await key('Escape');
}

async function detailFocus({ run, open, pick, key, searchFocus }) {
  await open('close', '近景文档卡与键盘焦点');
  await pick('c2', '选中近景文档卡');
  await run.match(`!!document.querySelector('.canvas-document-detail-ready')`, '近景详情显示');
  await key('Tab', '切入文档详情');
  await run.match(`document.activeElement.matches('.canvas-document-detail')`, '近景详情获得焦点');
  await key('Escape', '退出只读详情');
  await searchFocus('退出只读详情');
}

async function tagCards({ run, open, point, click, element, key }) {
  await open('map', '工作区标签与状态');
  for (const [title, name] of [['标签', '#复核'], ['状态', '复核'], ['状态', '清除状态']]) {
    await context(run, '风向标', await point('c4'));
    await hoverMenu(run, title);
    await click(name, name === '清除状态' ? menuItem('status:') : `[data-linnya-probe-menu-option^="${title === '标签' ? 'tag:' : 'status:'}"]`);
  }
  const saved = element('map', 'c4');
  await key('Meta+f');
  await run.fill('按标签搜索', { selector: '.canvas-search-panel input' }, '#复核');
  const results = await run.evaluate(`document.querySelector('.canvas-search-panel .canvas-panel-list')?.innerText`);
  run.check('business-assertion', '清除状态不删除标签，标签可搜索', saved.tags?.length === 1 && !saved.status && results?.includes('风向标'), { saved, results });
  await key('Escape');
}

async function history({ run, open, click, option, key }) {
  await open('map', '画布版本历史');
  await click('文档更多菜单', '.app-header-right [aria-label="更多菜单"]');
  await option('document-history');
  await run.match(`!!document.querySelector('.document-history-version')`, '版本列表');
  await click('预览版本', '.document-history-version:last-of-type');
  await run.match(`!!document.querySelector('.canvas-history-fit')`, '只读历史预览');
  await click('历史版本显示全部', '.canvas-history-fit', { retains: true });
  await key('Escape');
}

async function approval({ run, open, click, elements, searchFocus }, session, project) {
  await open('dense', '批量删除的确认与恢复');
  const cards = elements('dense').slice(0, 20);
  for (const [request, label] of [['refuse', '拒绝'], ['accept', '允许本批']]) {
    await requestCanvasDeletes(session, project, request, cards);
    await run.match(`document.querySelector('.canvas-agent-review-bar')?.innerText.includes('允许本批')`, '待确认的批量删除');
    await run.checkpoint('命令行申请删除二十张卡');
    const pending = elements('dense').length;
    await click(label);
    const count = elements('dense').length;
    run.check('business-assertion', `${label}前后卡片总数`, pending === 120 && count === (request === 'refuse' ? 120 : 100), { pending, count });
    await searchFocus(`处理批量删除（${label}）`);
  }
  if (await run.evaluate(`!!document.querySelector('.canvas-review-direction')`)) {
    await click('从屏幕边缘定位删除的卡', '.canvas-review-direction');
  }
  await click('展开删除详情', '.canvas-agent-review-summary');
  await click('恢复其中一张卡', '.canvas-review-target .linnya-ui-button');
  const restored = elements('dense').length;
  run.check('business-assertion', '只恢复一张删除卡', restored === 101, { restored });
  // 收起临时详情再看常驻审阅条是否还挡住方向提示。完成组只改审阅元数据，栈顶仍是刚才的单卡恢复。
  await click('收起删除详情', '.canvas-agent-review-summary');
  await click('完成审阅');
  await click('重做撤回');
  const reapplied = elements('dense').length;
  run.check('undo-redo', '完成审阅后只重做单卡撤回', restored === 101 && reapplied === 100, { restored, reapplied });
}

async function gestures({ run, open, key, point, view, elements }) {
  await open('map', '触碰框选与全包含框选');
  const from = await point('c1', -0.1, -0.2);
  const to = await point('c2', 0.45, 1.2);
  await run.action('从留白框住北岸并触碰南岸', 'drag', from, { to });
  const touch = await view('v.selection');
  await key('Escape');
  await run.action('按住 ⌘ 从相同位置框选', 'drag', from, { to, modifiers: resolveModifierKeys('Meta') });
  const inside = await view('v.selection');
  run.check('business-assertion', '框选区分触碰和全包含', touch.length === 2 && inside.length === 1 && inside[0] === 'c1', { touch, inside });
  const before = elements('map').length;
  await run.action('按住 Alt 拖动复制', 'drag', await point('c1'), { by: [55, -122], modifiers: resolveModifierKeys('Alt') });
  const copied = elements('map').length;
  await key('Meta+z');
  const restored = elements('map').length;
  run.check('undo-redo', 'Alt 复制后撤销', copied === before + 1 && restored === before, { before, copied, restored });
  await key('Escape');
}

export async function exploreCanvasFrontier(canvas, { check, seed, frontier, inventory, session, enableWheel }) {
  const { run } = canvas;
  const options = { catalog: new Map(inventory.map(row => [row.id, row])), frontier, check };
  run.startFrontier();
  // 先遍历不改变锚点的命令，再移动、删除或排布。每组只依赖种子中的指定文档。
  for (const [label, exercise] of [
    ['新建与编辑卡片', () => textAndFiles(canvas, seed)], ['媒体卡与长文', () => media(canvas)],
    ['追加选择', () => staleSelection(canvas)], ['详情焦点', () => detailFocus(canvas)], ['标签', () => tagCards(canvas)], ['框选', () => gestures(canvas)],
    ['搜索和小地图', () => searchAndMinimap(canvas)], ['连线浮条', () => lineTools(canvas, options)],
    ['连线菜单', () => edgeContext(canvas)], ['建立连接', () => connect(canvas)], ['分区', () => sections(canvas)],
    ['单选', () => cardTools(canvas)], ['对齐分布', () => alignment(canvas, options)],
    ['浮条加入对话', async () => {
      await canvas.open('map', '以卡片选区作为对话引用');
      await canvas.pick('c2', '选择南岸站');
      await canvas.button('加入对话');
    }],
    ['历史预览', () => history(canvas)], ['右键创建', () => rightClick(canvas, seed)], ['审阅条', () => review(canvas)], ['只读', () => readonly(canvas)],
    ['滚轮偏好', enableWheel], ['自动排布与缩放', () => arrange(canvas, options)], ['批量审阅', () => approval(canvas, session, seed.primary.id)],
    ['文件树', () => fileTree(canvas, seed)], ['偏好', () => settings(canvas)],
  ]) {
    run.setSurface(label);
    await check(label, exercise);
    if (await run.evaluate(`[...document.querySelectorAll('.modal-overlay,.settings-modal-overlay,.canvas-portal-menu,[role="menu"],.canvas-floating-panel')].some(node => node.offsetWidth && node.checkVisibility({opacityProperty: true}))`)) {
      await canvas.key('Escape', '收起当前浮层');
    }
  }
}

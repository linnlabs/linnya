import assert from 'node:assert/strict';
import { rendererStore } from '../functions/rendererStore.mjs';
import { openFixtureReport } from './fixtureDocument.mjs';

/** 允许的边缘偏差（CSS 像素）：几何取整误差以内。 */
const EDGE_TOLERANCE_PX = 1;

/**
 * 页面内一次收放：按钮点击后逐帧（rAF）读侧栏右缘、标题栏侧栏延伸右缘与正文左缘。
 * reverseAfterMs 不为 null 时在过渡途中再点一次（快速反向）。点击用 element.click()：
 * 这里验的是两段过渡的起跑与逐帧几何，与输入来源无关，页面内点击的时刻也比命令行逐条发送准。
 */
const toggleAndSample = reverseAfterMs => `new Promise(resolve => {
  const button = document.querySelector('.app-header-left .sidebar-toggle');
  const edge = (selector, side) => {
    const element = document.querySelector(selector);
    if (!element || getComputedStyle(element).display === 'none') return null;
    return Math.round(element.getBoundingClientRect()[side] * 10) / 10;
  };
  const samples = [];
  let clickAt = null;
  const tick = now => {
    samples.push({
      t: clickAt === null ? null : Math.round((now - clickAt) * 10) / 10,
      sidebar: edge('.sidebar-shell', 'right'),
      header: edge('.app-header .sidebar-extension', 'right'),
      content: edge('.app-layout > .main-container > .content-area', 'left'),
    });
    if (clickAt !== null && now - clickAt > 700) { resolve(samples); return; }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(now => {
    clickAt = now;
    button.click();
    if (${reverseAfterMs} !== null) setTimeout(() => button.click(), ${reverseAfterMs});
    requestAnimationFrame(tick);
  });
})`;

function assertEdgesTogether(samples) {
  const shown = samples.filter(sample => sample.sidebar !== null);
  // 侧栏要真的动过一段：否则说明没点到按钮，逐帧比较没有意义。
  const contents = samples.map(sample => sample.content);
  assert.ok(Math.max(...contents) - Math.min(...contents) >= 150, `正文左缘没有随收放移动：${JSON.stringify(contents)}`);
  assert.ok(shown.length >= 10, `侧栏可见的帧太少：${shown.length}`);
  for (const sample of shown) {
    assert.ok(Math.abs(sample.sidebar - sample.content) <= EDGE_TOLERANCE_PX,
      `点击后 ${sample.t}ms 侧栏右缘 ${sample.sidebar}px 与正文左缘 ${sample.content}px 不重合`);
    assert.ok(Math.abs(sample.header - sample.sidebar) <= EDGE_TOLERANCE_PX,
      `点击后 ${sample.t}ms 标题栏侧栏延伸右缘 ${sample.header}px 与侧栏右缘 ${sample.sidebar}px 不重合`);
  }
}

const TOGGLE = '.app-header-left .sidebar-toggle';
/** 有更新入口时收放的侧栏宽度：最宽，和入口右边离侧栏只剩二十多像素的默认宽度。 */
const UPDATE_ENTRY_SIDEBAR_WIDTHS = [500, 260];

/**
 * 一次收放期间每帧画完后读标题栏主窗格左缘与更新入口右缘。主窗格的位置来自 ResizeObserver，
 * 它在 rAF 之后、绘制之前才回调；在 rAF 里读到的是还没画出来的中间值，所以等到绘制后的消息任务再读。
 */
const toggleAndSampleHeader = `(async () => {
  const read = () => ({
    pane: document.querySelector('.app-header-right .header-pane--main').getBoundingClientRect().left,
    entry: document.querySelector('.app-header .app-update-entry').getBoundingClientRect().right,
  });
  const painted = () => new Promise(resolve => requestAnimationFrame(() => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(null);
  }));
  const samples = [{ t: 0, ...read() }];
  const started = performance.now();
  document.querySelector('.app-header-left .sidebar-toggle').click();
  // 过渡 300ms；多看一段才知道停下以后有没有再动第二次。
  while (performance.now() - started < 1000) {
    await painted();
    samples.push({ t: Math.round(performance.now() - started), ...read() });
  }
  return samples;
})()`;

/** 主窗格左缘全程不盖住更新入口，并且只朝一个方向走一次，中途不停下再走。 */
function assertHeaderMovesOnce(samples, direction) {
  for (const sample of samples) {
    assert.ok(sample.pane >= sample.entry, `点击后 ${sample.t}ms 主窗格左缘 ${sample.pane}px 盖住了右缘在 ${sample.entry}px 的更新入口`);
  }
  const moves = samples.slice(1).map((sample, index) => sample.pane - samples[index].pane);
  assert.ok(moves.every(move => move * direction >= -EDGE_TOLERANCE_PX), '主窗格走了回头路');
  const moving = moves.flatMap((move, index) => (Math.abs(move) > EDGE_TOLERANCE_PX ? [index] : []));
  assert.ok(moving.length > 0, '主窗格没有移动');
  const stalled = moving.slice(1).some((frame, index) => frame - moving[index] > 5);
  assert.equal(stalled, false, '主窗格停下后又动了第二次');
}

async function checkHeaderClearsUpdateEntry(run, evidence) {
  await run('fixture', 'update-state', 'ready');
  await run('wait', '--selector', '.app-header .app-update-entry', '--state', 'visible');
  for (const width of UPDATE_ENTRY_SIDEBAR_WIDTHS) {
    await run('eval', `(() => { const ui = ${rendererStore('ui')}; ui.setSidebarVisible(true); ui.setSidebarWidth(${width}); })()`);
    await run('wait', '--settle');
    for (const [name, direction] of [['收起', -1], ['展开', 1]]) {
      await evidence.check(`有更新入口时${name} ${width}px 侧栏：标题栏主窗格不盖住入口，只移动一次`, async () => {
        const { value: samples } = await run('eval', toggleAndSampleHeader);
        evidence.json(`更新入口-${name}-${width}`, samples);
        assertHeaderMovesOnce(samples, direction);
      });
      await run('wait', '--settle');
    }
  }
  await run('fixture', 'update-state', 'idle');
}

// 夹具文档可能开在主栏，也可能开在右栏（取决于项目当前是否停在对话上），所以不限定栏位；此时页面上只有这一个编辑器。
const EDITOR = '.ProseMirror[contenteditable="true"]';
const PARAGRAPH = `${EDITOR} .root-block-outer:last-child .base-block`;

/** 当前焦点、文档选区与侧栏显隐。选区只记锚点所在文字和偏移：夹具段落是一个文字节点。 */
const focusState = `(() => {
  const active = document.activeElement;
  const selection = getSelection();
  return {
    active: active ? active.tagName + '.' + String(active.className).split(' ')[0] : null,
    inEditor: Boolean(active && active.closest('${EDITOR}')),
    onToggle: active === document.querySelector('${TOGGLE}'),
    anchorIsText: selection.anchorNode ? selection.anchorNode.nodeType === Node.TEXT_NODE : false,
    anchorText: selection.anchorNode ? selection.anchorNode.textContent : null,
    anchorOffset: selection.anchorOffset,
    focusOffset: selection.focusOffset,
    sidebarShown: getComputedStyle(document.querySelector('.sidebar-shell')).display !== 'none',
  };
})()`;

async function readFocus(run) {
  return (await run('eval', focusState)).value;
}

/** 鼠标（CDP 真实按下、抬起）点侧栏按钮并等过渡结束；焦点去向取决于 mousedown 的默认行为，所以不能用 element.click()。 */
async function mouseToggle(run) {
  await run('click', '--selector', TOGGLE);
  await run('wait', '--settle');
}

/** 每项焦点检查从侧栏展开开始：前一项失败时可能停在收起状态，不能让后面的检查跟着误报。 */
async function startWithSidebarShown(run) {
  await run('eval', `${rendererStore('ui')}.setSidebarVisible(true)`);
  await run('wait', '--settle');
}

async function openMarkdownDocument(run) {
  await openFixtureReport(run, await run('fixture', 'project-overview'));
  await run('wait', '--selector', PARAGRAPH, '--state', 'visible');
  await run('wait', '--settle');
}

/**
 * 侧栏按钮与编辑焦点：鼠标点按钮不拿走编辑器的焦点和光标，点完直接接着输入；焦点不在编辑器时也不把它拉进编辑器；
 * 键盘聚焦按钮后空格、回车照常收放，焦点留在按钮上。敲字用真实按键：insertText 不看焦点，会直接写进文档选区。
 */
async function checkEditorFocus(run, evidence) {
  await openMarkdownDocument(run);
  await evidence.check('编辑器里有光标时鼠标点侧栏按钮：焦点和光标留在原处，接着敲的字落在原处', async () => {
    await startWithSidebarShown(run);
    // 点在段落第 3 个字的左半边，光标落进文字节点中间（点块中央会落在行尾空白，锚点可能是元素）。
    const { value: point } = await run('eval', `(() => {
      const text = document.createTreeWalker(document.querySelector('${PARAGRAPH}'), NodeFilter.SHOW_TEXT).nextNode();
      const range = document.createRange();
      range.setStart(text, 2);
      range.setEnd(text, 3);
      const rect = range.getBoundingClientRect();
      return [Math.round(rect.left + 1), Math.round(rect.top + rect.height / 2)];
    })()`);
    await run('click', '--at', point.join(','));
    const before = await readFocus(run);
    assert.ok(before.inEditor && before.sidebarShown && before.anchorIsText,
      `点正文后焦点应在编辑器里、光标在文字中、侧栏展开：${JSON.stringify(before)}`);
    await mouseToggle(run);
    const collapsed = await readFocus(run);
    assert.equal(collapsed.sidebarShown, false, '侧栏没有收起');
    assert.ok(collapsed.inEditor, `收起后焦点落到了 ${collapsed.active}`);
    assert.deepEqual([collapsed.anchorText, collapsed.anchorOffset, collapsed.focusOffset],
      [before.anchorText, before.anchorOffset, before.focusOffset], '收起后光标不在原处');
    // 不带 Shift 的字母键敲出小写字母。
    for (const key of ['K', 'E', 'E', 'P', 'Space', 'O', 'N']) await run('press', key);
    await run('wait', '--settle');
    const typed = await readFocus(run);
    const expected = before.anchorText.slice(0, before.anchorOffset) + 'keep on' + before.anchorText.slice(before.anchorOffset);
    assert.equal(typed.anchorText, expected, '接着敲的字没有落在原来的光标处');
    // 空格落进正文而不是再按一次按钮。
    assert.equal(typed.sidebarShown, false, '敲空格把侧栏又展开了');
    evidence.json('编辑焦点-鼠标收起', { before, collapsed, typed });
    // 整窗截图：夹具文档可能在主栏也可能在右栏。
    await run('shot');
    await mouseToggle(run);
    const expanded = await readFocus(run);
    assert.ok(expanded.sidebarShown && expanded.inEditor, `展开后焦点落到了 ${expanded.active}`);
  });
  await evidence.check('焦点不在编辑器时鼠标点侧栏按钮：不把焦点拉进编辑器', async () => {
    await startWithSidebarShown(run);
    await run('eval', 'document.activeElement.blur()');
    await mouseToggle(run);
    const collapsed = await readFocus(run);
    assert.equal(collapsed.sidebarShown, false, '侧栏没有收起');
    assert.equal(collapsed.inEditor, false, '焦点被拉进了编辑器');
    await mouseToggle(run);
    assert.equal((await readFocus(run)).inEditor, false, '展开时焦点被拉进了编辑器');
  });
  await evidence.check('键盘聚焦侧栏按钮后空格、回车都能收放，焦点留在按钮上', async () => {
    await startWithSidebarShown(run);
    await run('eval', `document.querySelector('${TOGGLE}').focus()`);
    await run('press', 'Space');
    await run('wait', '--settle');
    const bySpace = await readFocus(run);
    assert.ok(!bySpace.sidebarShown && bySpace.onToggle, `空格后：${JSON.stringify(bySpace)}`);
    await run('press', 'Enter');
    await run('wait', '--settle');
    const byEnter = await readFocus(run);
    assert.ok(byEnter.sidebarShown && byEnter.onToggle, `回车后：${JSON.stringify(byEnter)}`);
  });
}

/**
 * 左侧栏按钮收放：侧栏、标题栏里的侧栏延伸与正文同一帧起步、逐帧边缘重合，快速反向时也一样；
 * 有更新入口时标题栏主窗格让开它；再在 Markdown 文档里检查按钮与编辑焦点的关系。
 */
export async function sidebarToggleScenario({ run }, evidence) {
  await run('wait', '--selector', '.sidebar-shell', '--state', 'visible');
  await run('wait', '--settle');
  // 顺序依次接上一步的终态：展开 → 收起 → 收起 → 展开 → 展开。
  const cases = [
    ['收起侧栏', null],
    ['展开途中反向收起', 120],
    ['展开侧栏', null],
    ['收起途中反向展开', 120],
  ];
  for (const [name, reverseAfterMs] of cases) {
    await evidence.check(`${name}：侧栏右缘与正文左缘逐帧重合`, async () => {
      const { value: samples } = await run('eval', toggleAndSample(reverseAfterMs));
      evidence.json(`${name}-逐帧边缘`, samples);
      assertEdgesTogether(samples);
    });
    await run('wait', '--settle');
  }
  await checkHeaderClearsUpdateEntry(run, evidence);
  await checkEditorFocus(run, evidence);
}

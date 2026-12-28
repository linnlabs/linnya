export const paragraph = '.editor-main-content .root-block-outer:nth-child(2)';
const countPosition = `(() => {
  const { x, y } = document.querySelector('.document-pane__character-count').getBoundingClientRect();
  return { x, y };
})()`;

export async function selectParagraph(run) {
  // 根据首个文字行的实际位置拖选，避免用 ProseMirror API 改选区或依赖固定窗口坐标。
  const point = await run.evaluate(`(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('${paragraph} .editor-block'));
    const rect = range.getClientRects()[0];
    return [rect.left + 2, rect.top + rect.height / 2];
  })()`);
  // 上次格式操作可能保留选区，直接拖选会变成拖动选中文字。
  await run.action('收起旧选区', 'click', { point }, { retains: true });
  await run.action('拖选潮位段落开头', 'drag', { point }, { by: [112, 0], steps: 6 });
}

/** 让已有批注露出来，返回它的选择器。窗格放不下评论列时，评论收进段落右侧图标点开的卡片。 */
export async function showExistingAnnotation(run) {
  if (await run.evaluate('!!document.querySelector(".annotation-handle.is-pinned")')) {
    await run.action('点开段落批注卡片', 'click', { selector: '.annotation-handle.is-pinned' });
    await run.action('悬停已有批注', 'hover', { selector: '.editor-comment-popover .comment-thread' });
    return '.editor-comment-popover .comment-thread';
  }
  await run.action('向右滚动至批注', 'scroll', { selector: '.document-pane .editor-shell' }, { dx: 300, dy: 0 });
  await run.action('悬停已有批注', 'hover', { selector: '.editor-comment-column .comment-thread' });
  return '.editor-comment-column .comment-thread';
}

export async function enterBlockHistory(run) {
  await run.action('悬停有版本的段落', 'hover', { selector: `${paragraph} .content` });
  // 默认分栏的左分隔线占用按钮中心，按真实命中区域选择入口，并单独记下中心不可用的几何问题。
  const target = await run.evaluate(`(() => {
    const handle = document.querySelector('${paragraph} .block-version-handle');
    const rect = handle.getBoundingClientRect();
    const y = rect.top + rect.height / 2;
    const center = document.elementFromPoint(rect.left + rect.width / 2, y);
    const hits = [];
    for (let x = Math.ceil(rect.left); x < rect.right; x++) {
      if (handle.contains(document.elementFromPoint(x, y))) hits.push(x);
    }
    return { point: [hits[Math.floor(hits.length / 2)], y], width: rect.width, available: hits.length,
      center: handle.contains(center), covering: center?.getAttribute('class') };
  })()`);
  run.check('geometry', '块历史按钮中心可点击', target.center, target);
  return run.action('点击版本柄可见部分', 'click', target.available ? { point: target.point } : { selector: `${paragraph} .block-version-handle` });
}

export async function runEditorPilot(run, seed) {
  const click = (label, selector, options) => run.action(label, 'click', { selector }, options);
  const key = (label, key) => run.action(label, 'press', undefined, { key });
  await run.openDocument(seed.editor.article, '观测手记');
  const collapsed = await run.evaluate(countPosition);
  const expand = await click('展开格式栏', '.editor-command-bar-toggle');
  const expanded = await run.evaluate(countPosition);
  const collapse = await click('收起格式栏', '.editor-command-bar [aria-label="收起格式栏"]');
  const returned = await run.evaluate(countPosition);
  // 两端都回到原位仍可能在展开时跳动，必须同时对照中间状态。
  const stable = [expanded, returned].every(point => Math.abs(point.y - collapsed.y) <= 1);
  run.check('geometry', '格式栏收放时字数保持在同一行', stable, { collapsed, expanded, returned });
  run.verify(expand, stable);
  run.verify(collapse, stable);

  const menu = '.block-action-menu-wrapper';
  const openMenu = async () => {
    await run.action('悬停潮位段落', 'hover', { selector: `${paragraph} .content` });
    return click('打开段落块菜单', `${paragraph} .drag-handle`);
  };
  const first = await openMenu();
  const before = await run.checkpoint('段落块菜单', { within: menu });
  const dimensions = await run.evaluate(`(() => {
    const list = document.querySelector('${menu} .custom-select__options');
    const pane = document.querySelector('.document-pane').getBoundingClientRect();
    const handle = document.querySelector('${paragraph} .drag-handle').getBoundingClientRect();
    const available = Math.max(handle.top - pane.top, pane.bottom - handle.bottom);
    return { available, client: list.clientHeight, content: list.scrollHeight };
  })()`);
  // 窗口确实容不下时应允许滚动。留出下拉层边距和表面内边距。
  const fits = dimensions.content + 32 > dimensions.available || dimensions.content <= dimensions.client + 1;
  run.check('geometry', '可用高度足够时块菜单完整显示', fits, dimensions);
  run.verify(first, fits);
  await run.action('Esc 关闭块菜单', 'press', undefined, { key: 'Escape', closing: true });
  await openMenu();
  run.compare('round-trip', '重开块菜单', before, await run.checkpoint('重开块菜单', { within: menu }));
  await key('返回正文', 'Escape');
}

export async function exerciseEditorChecks(run, seed, check) {
  const click = (label, selector, options) => run.action(label, 'click', { selector }, options);
  const press = key => run.action(key, 'press', undefined, { key });
  const body = () => run.evaluate(`document.querySelector('.editor-main-content .ProseMirror').innerText`);
  const search = '.find-replace-input[placeholder="查找"]';
  const replacement = '.find-replace-input[placeholder="替换为"]';
  await check('查找与替换', async () => {
    await click('聚焦潮位段落', `${paragraph} .content`, { retains: true });
    const original = await body();
    await press('Meta+f');
    await run.match('document.querySelector(".find-replace-panel")?.checkVisibility({opacityProperty:true})', '查找面板可见');
    const readSearch = () => run.evaluate(`(() => {
      const field = document.querySelector('${search}');
      const panel = field.closest('.draggable-panel').getBoundingClientRect();
      return { focused: document.activeElement === field, left: panel.left, right: panel.right, viewport: innerWidth };
    })()`);
    const first = await readSearch();
    await run.checkpoint('首次打开查找面板');
    await click('点击查找输入框', search, { retains: true });
    await press('Escape');
    await click('聚焦潮位段落', `${paragraph} .content`, { retains: true });
    await press('Meta+f');
    const again = await readSearch();
    run.check('round-trip', '首次与再次打开查找应聚焦同一输入框', first.focused && again.focused, { first, again });
    await run.fill('查找「潮位」', { selector: search }, '潮位');
    await run.match('document.querySelector(".find-replace-count")?.innerText.includes("/ 2")', '两个匹配');
    await click('下一处匹配', '.find-replace-panel [aria-label=下一个]');
    await click('上一处匹配', '.find-replace-panel [aria-label=上一个]');
    await run.fill('替换为「读数」', { selector: replacement }, '读数');
    const changed = await click('替换当前匹配', '[title="替换当前匹配"]');
    const content = await body();
    const replaced = content.includes('读数') && content.replace('读数', '潮位') === original;
    run.check('form', '只替换一个匹配', replaced, { content });
    run.verify(changed, replaced);
    await click('聚焦查找框', search, { retains: true });
    await press('Escape');
    await click('正文重新取得焦点', `${paragraph} .content`, { retains: true });
    await press('Meta+z');
    const restored = await body();
    run.check('undo-restoration', '撤销一次替换后全文复原', restored === original, { original, restored });
  });
  await check('历史对比', async () => {
    const result = await enterBlockHistory(run);
    const versions = await run.evaluate('document.querySelectorAll(".timeline-node").length');
    run.check('business-assertion', '两个块版本可供比较', versions === 2, { versions });
    run.verify(result, versions === 2);
    await click('查看较早版本', '.timeline-track + .timeline-node', { retains: true });
    await click('退出时间轴', '.history-timeline-exit-button');
  });
  await check('图片与文献往返', async () => {
    await run.openDocument(seed.editor.image, '样区照片');
    const width = () => run.evaluate('document.querySelector(".image-container img")?.naturalWidth');
    await run.match('document.querySelector(".image-container img")?.complete', '图片加载');
    const before = await width();
    await run.openDocument(seed.editor.sources, '参考来源');
    const loaded = await run.evaluate(`!!document.querySelector('.markdown-document-reference') &&
      document.querySelector('.bibliography-list')?.innerText.includes('合成潮汐年鉴')`);
    run.check('form', '保存后副本同时保留文献和文档引用', Boolean(loaded));
    await run.openDocument(seed.editor.image, '样区照片');
    await run.match('document.querySelector(".image-container img")?.complete', '再次加载图片');
    const after = await width();
    run.check('round-trip', '切回文档仍能解码原图', before === 480 && after === before, { before, after });
  });
  await check('格式栏过渡中继续输入', async () => {
    await run.openDocument(seed.editor.scratch, '插入练习');
    const initial = await body();
    for (const delay of [0, 60, 150]) {
      const elapsed = await run.interruptClicks(`展开格式栏后 ${delay}ms 点击正文`, { selector: '.editor-command-bar-toggle' },
        { selector: '.root-block-outer:first-child .content' }, delay);
      const focused = await run.evaluate('document.activeElement.matches(".ProseMirror")');
      run.check('interrupt', `格式栏展开时点击正文（${delay}ms）`, focused && await body() === initial, { elapsed, focused });
      await click('收起格式栏', '.editor-command-bar [aria-label="收起格式栏"]');
    }
  });
}

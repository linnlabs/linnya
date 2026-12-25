import { paragraph, selectParagraph, showExistingAnnotation } from './probeEditorPilot.mjs';

// 普通遍历会在切换文档后丢失剪贴板、当前选区或待审修订。这些跨状态断言需要连续执行。
export async function exerciseEditorTransitions(run, seed, check) {
  const docs = seed.editor;
  const click = (label, selector) => run.action(label, 'click', { selector });
  const hover = (label, selector) => run.action(label, 'hover', { selector });
  const key = key => run.action(key, 'press', undefined, { key });
  const menu = async (root, value, label) => {
    await hover('悬停目标段落', `${root} .content`);
    await click('展开块操作', `${root} .drag-handle`);
    return click(label, `[data-linnya-probe-menu-option="${value}"]`);
  };
  const open = async (id, label) => {
    run.setRegion('.editor-main-content', label);
    await run.openDocument(id, label);
  };
  await check('段落引用返回来源', async () => {
    await open(docs.article, '复制第二段的引用');
    await menu(paragraph, 'copy-block-reference', '复制段落引用');
    await open(docs.scratch, '粘贴块引用');
    await click('定位到练习段落', '.root-block-outer:first-child .content');
    await key('Enter');
    await key('Meta+V');
    await click('跳到被引用段落', '.markdown-document-reference');
    await run.match('!!document.querySelector(".document-reference-return__button")', '返回来源入口');
    const back = await click('回到引用来源', '.document-reference-return__button');
    const restored = await run.evaluate(`document.querySelector('.document-tab.is-active')?.innerText.includes('插入练习') &&
      !!document.querySelector('.markdown-document-reference')`);
    run.check('round-trip', '块引用跳转后返回原文档', restored);
    run.verify(back, restored);
  });
  for (const name of ['文字颜色', '文字高亮']) {
    await check(`${name}应用与清除`, async () => {
      await open(docs.article, name);
      await selectParagraph(run);
      const button = `.text-selection-toolbar [aria-label="${name}"]`;
      const picker = `.text-selection-color-panel [role="radiogroup"][aria-label="${name}"]`;
      const marks = () => run.evaluate(`document.querySelector('${paragraph} .editor-block').innerHTML`);
      const initial = await marks();
      await click(`打开${name}`, button);
      const applied = await click(`选用第二种${name}`, `${picker} [role="radio"]:nth-child(3)`);
      const changed = await marks();
      await click(`重开${name}`, button);
      const cleared = await click(`清除${name}`, `${picker} [role="radio"]:first-child`);
      const restored = await marks();
      run.check('round-trip', `${name}应用后可清除`, initial !== changed && initial === restored, { initial, changed, restored });
      run.verify(applied, initial !== changed);
      run.verify(cleared, initial === restored);
    });
  }
  await check('选区链接', async () => {
    await open(docs.article, '选区链接');
    await selectParagraph(run);
    const button = '.text-selection-toolbar [aria-label=链接]';
    const form = '.text-selection-link-form';
    await click('打开链接输入', button);
    await run.fill('输入 https://example.invalid/sample', { selector: `${form} input` }, 'https://example.invalid/sample');
    await click('应用链接', `${form} button[type=button].linnya-ui-button`);
    const url = () => run.evaluate(`document.querySelector('${paragraph} a')?.getAttribute('href')`);
    const href = await url();
    await click('重新编辑选区链接', button);
    const removed = await click('移除链接', `${form} [aria-label=移除链接]`);
    const cleared = !await url();
    run.check('form', '链接应用与移除只改变选区标记', href === 'https://example.invalid/sample' && cleared, { href, cleared });
    run.verify(removed, cleared);
  });
  await check('新增与取消批注', async () => {
    await open(docs.article, '取消批注');
    await hover('显示第二段批注柄', `${paragraph} .content`);
    await click('新增段落批注', `${paragraph} .annotation-handle`);
    await run.fill('输入待取消的合成批注', { selector: '[data-comment-draft] textarea' }, '待取消的合成批注');
    const cancel = await key('Escape');
    const discarded = await run.evaluate(`!document.querySelector('[data-comment-draft]')`);
    const annotation = await showExistingAnnotation(run);
    const kept = discarded && await run.evaluate(`document.querySelector('${annotation}')?.innerText.includes('核对采样日期')`);
    run.check('form', '取消创建保留已有批注', kept);
    run.verify(cancel, kept);
  });
  await check('自定义审阅角色', async () => {
    await open(docs.article, '审阅角色设置');
    await click('文档更多菜单', '.app-header-right [aria-label=更多菜单]');
    await click('审阅此文档', '[data-linnya-probe-menu-option=review-document]');
    await click('选择审阅角色', '.review-agent-select-trigger');
    await click('创建自定义角色', '[data-linnya-probe-menu-option=__create_new__]');
    const form = '.review-agent-creator-view';
    await run.fill('角色名「记录员」', { selector: `${form} input` }, '记录员');
    await run.fill('检查计量单位', { selector: `${form} .field:nth-child(2) textarea` }, '检查计量单位');
    await run.fill('采样单位为米', { selector: `${form} .field:nth-child(3) textarea` }, '采样单位为米');
    await click('保存本地角色', `${form} .action-area button`);
    await hover('显示角色操作', '.selected-agent-card:has(.agent-actions button + button)');
    await click('重开记录员设置', '.selected-agent-card:has(.agent-actions button + button) button:first-child');
    await click('退出编辑角色', `${form} .section-header button`);
    await hover('显示角色操作', '.selected-agent-card:has(.agent-actions button + button)');
    await click('从已选移出记录员', '.selected-agent-card:has(.agent-actions button + button) .agent-actions button:last-child');
    await key('Escape');
  });
  await check('查找选项响应', async () => {
    await open(docs.article, '查找选项');
    await click('定位到潮位段落', `${paragraph} .content`);
    await key('Meta+f');
    await run.fill('查找潮位', { selector: '.find-replace-input[placeholder=查找]' }, '潮位');
    for (const entry of (await run.scene()).entries.filter(item => item.at && item.role === 'checkbox' && item.tag === 'label')) {
      await run.action(`点击查找选项「${entry.name}」`, 'click', { entry });
    }
    await click('关闭查找替换', '.draggable-panel:has(.find-replace-panel) .close-btn');
  });
  await check('批注编辑取消', async () => {
    await open(docs.article, '已有批注');
    const annotation = await showExistingAnnotation(run);
    if (!await run.evaluate(`document.querySelector('${annotation}').classList.contains('is-open')`)) await click('打开现有批注', annotation);
    await click('展开批注的更多操作', `${annotation} [aria-haspopup=menu]`);
    await click('编辑现有批注', '.comment-action-menu__portal [role=menuitem]');
    await click('取消编辑批注', '.comment-composer__actions button');
    if (annotation.startsWith('.editor-comment-column'))
      await run.action('回到正文左侧', 'scroll', { selector: '.document-pane .editor-shell' }, { dx: -300, dy: 0 });
  });
  await check('块内容弹窗', async () => {
    await open(docs.article, '段落来源与抽取');
    await menu(paragraph, 'view-markdown-source', '查看 Markdown 原文');
    await key('Escape');
    await menu(paragraph, 'extract-to-note', '提取为新文档');
    await click('展开笔记位置', '.note-extraction [aria-label=保存位置]');
    await click('选回已选中的项目根目录', '.select-option[aria-selected=true]');
    await key('Escape');
    await key('Escape');
  });
  await check('图像预览与关闭', async () => {
    await open(docs.image, '图像预览');
    await hover('显示图片工具', '.image-container img');
    await click('预览图片', '.image-block-controls [aria-label=预览图片]');
    const retained = await run.action('点击预览原图', 'click', { selector: '.image-preview-modal img' }, { retains: true });
    const shown = await run.evaluate(`!!document.querySelector('.image-preview-modal img')`);
    run.check('business-assertion', '点击大图保留预览', shown);
    run.verify(retained, shown);
    await key('Escape');
  });
  await check('文献日期浮层', async () => {
    await open(docs.sources, '参考文献日期');
    await hover('悬停参考文献', '.bibliography-block');
    await click('切换文献样式', '.bibliography-style-toggle');
    await click('选择文献标记', '.citation-mark');
    await click('编辑文献', '.editor-citation-popover button');
    await click('选择日期', '.citation-edit-form .sdp-input');
    await click('选择今天', '.sdp-panel [aria-current=date]');
    await click('关闭文献编辑', '.draggable-panel:has(.citation-edit-form) .close-btn');
  });
  await check('表头行菜单', async () => {
    await open(docs.table, '表头开关');
    await hover('悬停表头', '.table-block th');
    await click('展开表头行菜单', '.table-structure-handle--row');
    const changed = await click('取消表头', '[data-linnya-probe-menu-option=toggle-header]');
    const removed = await run.evaluate(`!document.querySelector('.table-block th') && !!document.querySelector('.table-block td')`);
    run.check('business-assertion', '取消表头保留数据区', removed);
    run.verify(changed, removed);
  });
  await check('插入空标题和表格', async () => {
    await open(docs.scratch, '插入标题与表格');
    await click('定位到练习首段', '.root-block-outer:first-child .content');
    for (const level of [1, 2, 3]) {
      await key('Enter');
      await run.action('输入 /', 'type', undefined, { text: '/' });
      await click(`插入空标题 H${level}`, `[data-linnya-probe-menu-option=heading${level}]`);
    }
    await key('Enter');
    await click('展开格式栏', '.editor-command-bar-toggle');
    await click('标题级别', '.editor-command-bar [aria-label=标题级别]');
    await click('二级标题', '[data-linnya-probe-menu-option="2"]');
    await click('插入表格', '.editor-command-bar [aria-label=插入表格]');
    await click('切换表头行', '.table-size-selector label');
    await click('选择 3 × 3 单元格', '.table-size-selector .grid-row:nth-child(3) .grid-cell:nth-child(3)');
  });
  await check('手动新增引用', async () => {
    await open(docs.sources, '插入手工文献');
    await click('定位到首段', '.root-block-outer:first-child .content');
    await key('Enter');
    await run.action('输入 /引用', 'type', undefined, { text: '/引用' });
    await click('插入引用', '[data-linnya-probe-menu-option=citation]');
    await click('网页或手动', '.citation-tab:last-child');
    await click('手动输入', '.source-type-section label:last-child');
    await run.fill('输入「合成观测记录」', { selector: '.citation-web-manual-tab .form-group:first-child input' }, '合成观测记录');
    const inserted = await click('插入第二条文献', '.citation-web-manual-tab .action-section button:last-child');
    const count = await run.evaluate(`document.querySelectorAll('.citation-mark').length`);
    run.check('form', '手工文献追加后仍保留首条引用', count === 2, { count });
    run.verify(inserted, count === 2);
  });
  for (const [document, action, label] of [[docs.revision, 'accept', '接受修订'], [docs.long, 'reject', '长文拒绝修订']]) {
    await check(label, async () => {
      await open(document, label);
      await hover('悬停待确认的第一段', '.root-block-outer:first-child .content');
      await run.match('!!document.querySelector(".revision-toolbar")', '块修订工具条');
      const result = await click(label, `.revision-toolbar .${action}-btn`);
      const text = await run.evaluate(`document.querySelector('.root-block-outer:first-child .content').innerText`);
      const expected = action === 'accept' ? '测站更正记录。' : '第 1 天的采样记录。';
      run.check('business-assertion', label, text.trim() === expected, { text, expected });
      run.verify(result, text.trim() === expected);
    });
  }
  await check('长文处理修订后仍可操作相邻段', async () => {
    await hover('修订后悬停第二段', `${paragraph} .content`);
    const status = await run.evaluate(`(() => {
      const root = document.querySelector('${paragraph}');
      const handle = root.querySelector('.drag-handle');
      return { hovered: root.matches(':hover'), mounted: Boolean(handle), visible: Boolean(handle?.checkVisibility({opacityProperty:true})) };
    })()`);
    run.check('business-assertion', '长文拒绝首段修订后相邻段仍显示操作柄', status.visible, status);
  });
  await check('长文版本恢复', async () => {
    // 单独测量从其他文档切回长文，避免修订更新影响历史入口的挂载。
    await open(docs.article, '返回普通文档');
    await open(docs.long, '虚拟渲染文档历史');
    await hover('显示长文批注柄', `${paragraph} .content`);
    await click('长文添加批注', `${paragraph} .annotation-handle`);
    await key('Escape');
    await run.action('回到长文左侧', 'scroll', { selector: '.document-pane .editor-shell' }, { dx: -300, dy: 0 });
    await menu(paragraph, 'create-version', '为第二段创建快照');
    await click('聚焦第二段', `${paragraph} .content`);
    await run.action('输入「修订」', 'type', undefined, { text: '修订' });
    await menu(paragraph, 'view-history', '对照历史版本');
    await click('应用原版本', '.history-timeline-action-button:not(.history-timeline-exit-button)');
    await key('Escape');
  });
}

import { enterBlockHistory, paragraph, selectParagraph } from './probeEditorPilot.mjs';
import { exploreFrontier } from './probeFrontier.mjs';

// 只描述让编辑器显示入口的前置动作。某一层到底有哪些按钮、表单和子菜单由实际 DOM 决定。
function editorSurfaces(run, seed) {
  const click = (label, selector) => run.action(label, 'click', { selector }, { retains: true });
  const hover = (label, selector) => run.action(label, 'hover', { selector });
  const press = key => run.action(key, 'press', undefined, { key });
  const type = text => run.action(`输入 ${text}`, 'type', undefined, { text });
  const visible = selector => run.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].some(node => node.checkVisibility({opacityProperty:true}))`);
  const block = '.editor-main-content .root-block-outer';
  function blockMenu(selector) {
    return async () => {
      await hover('悬停正文块', `${selector} .content`);
      await click('打开块操作菜单', `${selector} .drag-handle`);
    };
  }
  const insert = text => async () => {
    await click('聚焦练习首段', `${block}:first-child .content`);
    await press('Enter');
    await type(text);
  };
  const header = (name, value) => async () => {
    await click('打开文档更多菜单', '.app-header-right [aria-label=更多菜单]');
    await click(name, `[data-linnya-probe-menu-option="${value}"]`);
  };
  const surfaces = [
    ['斜杠菜单', 'scratch', `.slash-menu-wrapper,.ai-writing-container-horizontal,.latex-input-panel,.table-size-selector`, insert('/')],
    ['查找替换', 'article', '.find-replace-panel', async () => {
      await click('聚焦潮位段落', `${paragraph} .content`);
      await press('Meta+f');
      await run.match('document.querySelector(".find-replace-panel")?.checkVisibility({opacityProperty:true})', '查找面板可见');
      await click('聚焦查找框', '.find-replace-input[placeholder=查找]');
      await press('Escape');
      await click('聚焦潮位段落', `${paragraph} .content`);
      await press('Meta+f');
      await run.fill('查找潮位', { selector: '.find-replace-input[placeholder=查找]' }, '潮位');
    }],
    ['段落操作', 'article', '.block-action-menu-wrapper,.new-annotation,.history-timeline,.block-color-picker', blockMenu(paragraph)],
    ['目录', 'article', '.outline-toggle-button,.outline-sidebar', () => hover('悬停目录', '.outline-toggle-button')],
    ['选区工具条', 'article', '[data-editor-floating-toolbar]', () => selectParagraph(run)],
    ['块版本', 'article', '.history-timeline', async () => {
      await enterBlockHistory(run);
    }],
    ['批注', 'article', '.annotation-layer', async () => {
      await run.action('向右滚动至批注', 'scroll', { selector: '.document-pane .editor-shell' }, { dx: 300, dy: 0 });
      await hover('悬停已有批注', '.annotation-panel');
    }],
    ['文献卡片', 'sources', '.editor-citation-popover,.bibliography-block', () => click('点开文献序号', '.citation-mark')],
    ['文档引用', 'sources', '.document-reference-return', () => click('打开引用文档', '.markdown-document-reference')],
    ['插入文献', 'scratch', '.citation-panel', async () => {
      await insert('/引用')();
      await click('选择引用', '[data-linnya-probe-menu-option=citation]');
    }],
    ['行内公式', 'blocks', '.latex-input-panel', () => click('点击行内公式', '.inline-latex-rendered')],
    ['独立公式', 'blocks', '.latex-input-panel', () => click('点击块公式', '.latex-rendered-content')],
    ['代码块', 'blocks', '.code-block-outer', () => hover('悬停代码块', '.code-block-outer')],
    ['图片操作', 'image', '.image-block-vue-node-view,.image-resize-panel', () => hover('悬停样区图片', '.image-container img')],
    ['图片块菜单', 'image', '.block-action-menu-wrapper', blockMenu('.contains-imageBlock')],
    ['图表阅读', 'chart', '.chart-surface', () => hover('悬停观测图表', '.chart-surface')],
    ['图表编辑', 'chart', '.block-action-menu-wrapper,.chart-surface', blockMenu('.contains-chartBlock')],
    ['表格块菜单', 'table', '.block-action-menu-wrapper', blockMenu('.contains-table')],
    ['表格行列', 'table', '.table-structure-chrome,.table-structure-menu', () => hover('悬停表格', '.table-block')],
    ['表格选区', 'table', '[data-editor-floating-toolbar],.table-toolbar-root', () => run.action('拖选相邻表格单元格', 'drag',
      { selector: 'table.table-block tbody tr:last-child td:first-child' }, { to: { selector: 'table.table-block tbody tr:last-child td:last-child' }, steps: 5 })],
    ['底部格式栏', 'scratch', '.editor-command-bar,.table-size-selector', async () => {
      await click('聚焦练习首段', `${block}:first-child .content`);
      if (await visible('.editor-command-bar-toggle')) await click('展开底部格式栏', '.editor-command-bar-toggle');
    }],
    ['审阅设置', 'article', '.header-tool-panel', header('审阅此文档', 'review-document')],
    ['阅读排版', 'article', '.reading-typography-panel', header('阅读排版', 'reading-typography')],
    ['修订', 'revision', '.revision-toolbar,.revision-global-toolbar', () => hover('悬停修订', `${block}:first-child`)],
  ];
  return surfaces.map(([label, document, region, prepare]) => ({ label, region, async enter() {
    if (await visible('.modal-overlay,.block-action-menu-wrapper,[role=menu],[role=listbox],.latex-input-panel,.header-tool-panel')) await press('Escape');
    // 查找和文献面板的 Esc 只在内部获得焦点时处理，跨文档仍会保留，须从面板的关闭按钮退出。
    const close = (await run.scene()).entries.find(entry => entry.at && entry.name === '关闭' && entry.context?.editorTarget);
    if (close) await run.action('关闭上一个面板', 'click', { entry: close });
    await run.openDocument(seed.editor[document], label);
    const shell = '.document-pane .editor-shell';
    const left = await run.evaluate(`document.querySelector('${shell}').scrollLeft`);
    if (left) await run.action('回到正文左侧', 'scroll', { selector: shell }, { dx: -left, dy: 0 });
    await prepare();
  } }));
}

export async function exploreEditorFrontier(run, options, check) {
  const { queue, frontier } = options;
  run.startFrontier();
  const surfaces = editorSurfaces(run, options.seed);
  queue.surface ??= 0;
  while (queue.surface < surfaces.length) {
    const { label, enter, region } = surfaces[queue.surface];
    run.setEditorRegion(region, label);
    let completed = false;
    await check(label, async () => {
      await exploreFrontier(run, { ...options, enter });
      completed = true;
    });
    if (!completed) {
      // 前置入口消失时不要在下一个界面消费这批旧目标，也不能循环重开同一页直到耗尽预算。
      for (const job of queue.pending.values()) {
        queue.blocked.set(job.key, { target: job.label, ids: job.ids, reason: 'restore-missing' });
        run.coverage.exercise(job.ids, { blocked: 'restore-missing' });
      }
      queue.pending.clear();
    }
    const last = frontier.attempts.at(-1);
    if (!queue.pending.size) queue.surface++;
    queue.moreSurfaces = queue.surface < surfaces.length;
    if (last?.destructive && last.branch === options.branch && last.outcome) return;
  }
}

import { exploreSurfaces } from './probeFrontier.mjs';
import { openSlide, openSlideWith, selectSlidesElement } from './probeSlidesPilot.mjs';

// 选中元素后出现的浮条、颜色面板、字号与字体下拉和 AI 输入框都属于“这个元素”的操作面。
const elementLayers = '.slides-element-property-toolbar,.dropdown-panel,[role=menu],[role=listbox],.source-selection-prompt,' +
  '.slides-manual-resize-handle,.slides-inline-text-editor';

// 只描述让演示稿显示入口的前置动作。每层有哪些按钮、菜单和输入由实际 DOM 决定。
function slidesSurfaces(run, seed) {
  const ids = seed.slides;
  const click = (label, selector) => run.action(label, 'click', { selector }, { retains: true });
  const press = key => run.action(key, 'press', undefined, { key, closing: key === 'Escape' });
  const visible = selector => run.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].some(node => node.checkVisibility({opacityProperty:true}))`);
  const element = (target, label) => async () => {
    await openSlideWith(run, target);
    await selectSlidesElement(run, label, target);
  };
  const header = (name, value) => async () => {
    await click('打开文档更多菜单', '.app-header-right [aria-label=更多菜单]');
    await click(name, `[data-linnya-probe-menu-option="${value}"]`);
  };
  const surfaces = [
    ['编辑命令条', 'deck', '.slides-editing-command-bar', () => openSlide(run, 1)],
    ['幻灯片列表与缩放', 'deck', '.deck-navigator,.stage-zoom-controls,[role=menu]', () => openSlide(run, 2)],
    ['缩略图菜单', 'deck', '[role=menu]', () => run.action('右键第 2 页缩略图', 'click',
      { selector: '.deck-navigator [draggable=true][aria-label="第 2 页"]' }, { button: 'right', retains: true })],
    ['平铺视图', 'deck', '.slide-grid,.deck-navigator', () => click('切到平铺视图', '.deck-navigator__views [data-option-value=grid]')],
    ['文字元素', 'deck', elementLayers, element({ kind: 'text', text: '海岸潮位观测汇报' }, '选中封面标题')],
    ['文字编辑', 'deck', elementLayers, async () => {
      await openSlideWith(run, { kind: 'text', text: '两组测站' });
      await selectSlidesElement(run, '双击进入副标题编辑', { kind: 'text', text: '两组测站' }, 'dblclick');
    }],
    ['形状元素', 'deck', elementLayers, element({ kind: 'shape', text: '北岸' }, '选中带文字的矩形')],
    ['多选', 'deck', elementLayers, async () => {
      await openSlideWith(run, { kind: 'shape', text: '北岸' });
      await selectSlidesElement(run, '选中带文字的矩形', { kind: 'shape', text: '北岸' });
      await press('Meta+a');
    }],
    ['图片元素', 'deck', elementLayers, element({ kind: 'image' }, '选中合成图片')],
    ['表格元素', 'deck', elementLayers, element({ kind: 'table' }, '选中采样表格')],
    ['形状文字编辑', 'deck', elementLayers, async () => {
      await openSlideWith(run, { kind: 'shape', text: '北岸' });
      await selectSlidesElement(run, '双击进入矩形文字', { kind: 'shape', text: '北岸' }, 'dblclick');
    }],
    ['图表元素', 'deck', elementLayers, element({ kind: 'chart' }, '选中柱状图')],
    ['公式元素', 'deck', elementLayers, element({ kind: 'formula' }, '选中块公式')],
    ['溢出长文本', 'deck', elementLayers, element({ kind: 'text', text: '清晨与午后' }, '选中溢出的长段落')],
    ['文档更多菜单', 'deck', '.app-header-right [aria-label=更多菜单],[role=menu]', () => click('打开文档更多菜单', '.app-header-right [aria-label=更多菜单]')],
    ['导出 PPTX', 'deck', '.modal-container', header('导出 PPTX', 'export-pptx')],
    ['导出图片', 'deck', '.modal-container', header('导出图片', 'export-images')],
    ['被引用', 'deck', '.modal-container', header('被引用', 'document-backlinks')],
    ['版本历史', 'history', '.modal-container', header('历史版本', 'document-history')],
    ['空白文稿', 'empty', '.slides-view', () => openSlide(run, 1)],
    ['未完成草稿', 'draft', '.slides-view', async () => {}],
  ];
  return surfaces.map(([label, document, region, prepare]) => ({ label, region, async enter() {
    if (await visible('.modal-overlay,[role=menu],[role=listbox],.dropdown-panel,.source-selection-prompt')) await press('Escape');
    // 行内编辑器不是弹层，Esc 只结束编辑，不按关闭弹层判定。
    if (await visible('.slides-inline-text-editor')) await run.action('Esc 结束文字编辑', 'press', undefined, { key: 'Escape' });
    await run.openDocument(ids[document], label);
    // 新副本里第一次打开演示稿时插件页面和它的界面状态异步挂载，等两者就绪再读视图状态。
    await run.match(`Boolean(document.querySelector('.document-pane .slides-view') &&
      document.querySelector("#app").__vue_app__.config.globalProperties.$pinia._s.get('slides-ui'))`, '演示稿界面挂载');
    // 上一个界面可能停在平铺视图、放大倍数或折叠列表，统一回到单页适应窗口再进入下一层。
    if (document !== 'draft') {
      if (await visible('.deck-navigator__views [data-option-value=slide][aria-checked=false]')) await click('回到单页视图', '.deck-navigator__views [data-option-value=slide]');
      if (await visible('.deck-navigator__collapse[aria-expanded=false]')) await click('展开幻灯片列表', '.deck-navigator__collapse');
      if (!await run.evaluate(`document.querySelector("#app").__vue_app__.config.globalProperties.$pinia._s.get('slides-ui').zoomMode === 'fit'`)) {
        await click('打开缩放菜单', '.stage-zoom-controls__menu');
        await click('适应窗口', '[data-linnya-probe-menu-option="fit"]');
      }
    }
    await prepare();
  } }));
}

export async function exploreSlidesFrontier(run, options, check) {
  return exploreSurfaces(run, options, check, slidesSurfaces(run, options.seed));
}

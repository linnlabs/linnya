import { evaluate } from './cdpClient.mjs';

// 这段函数和 inspectScene 一起在 Renderer 上下文执行。量真实视口，不能用宿主的外框替代滚动区。
function horizontalOverflow(element) {
  const { clientWidth, scrollWidth } = element;
  if (!clientWidth || scrollWidth - clientWidth <= 1 || !element.clientHeight) return;
  const style = getComputedStyle(element);
  const scrollable = ['auto', 'scroll'].includes(style.overflowX);
  const tableSelector = 'table,[role=table],[role=grid],[role=treegrid]';
  const table = element.matches(tableSelector) ? element : element.querySelector(tableSelector);
  // 普通文本的省略、裁切和输入框内部滚动是控件自身的行为。禁滚容器只检查实际裁掉的表格。
  if (!scrollable && (!table || !['hidden', 'clip'].includes(style.overflowX))) return;
  if (element.matches('input,textarea,select,[contenteditable=true]') ||
      !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return;
  const box = element.getBoundingClientRect();
  const left = box.left + element.clientLeft;
  const right = left + clientWidth;
  const x = (Math.max(left, 0) + Math.min(right, innerWidth)) / 2;
  const y = (Math.max(box.top, 0) + Math.min(box.bottom, innerHeight)) / 2;
  if (!element.contains(document.elementFromPoint(x, y))) return;

  // 两种概览表都装了双轴 OverlayScrollbars。对话详情分栏和看板允许横移，文件表默认列从 1280 起应放得下。
  if (scrollable) {
    if (innerWidth <= 980 || /^(x|inline|both)( |$)/u.test(style.scrollSnapType) ||
        element.matches('pre,[role=tablist],.project-overview-toolbar,[data-linnya-scrollbar=hidden]')) return;
    if (element.closest('.project-overview__scroll') && element.querySelector('.project-overview__board-wrap')) return;
    // 幻灯片列表是横向虚拟列表；舞台只有放大到超过适应窗口时才需要横移。适应窗口时出现横向滚动仍要报告。
    if (element.matches('.deck-filmstrip__viewport')) return;
    if (element.matches('.slide-stage-scroll-viewport') &&
      document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia?._s.get('slides-ui')?.zoomMode !== 'fit') return;
    // DataGrid 按内容定列宽，固定首尾列并为中间列专设横向滚动区；多维表格网格与看板泳道同样专设横向滚动区。
    if (element.matches('.linnya-ui-data-grid__scroll,.base-grid__viewport,.base-board__scroll-host,.base-grid__summary-track') ||
      table?.matches('.project-conversations__table')) return;
    if (table?.matches('.project-overview__table') && innerWidth < 1280) return;
  }
  const clipped = child => {
    const rect = child.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && (rect.left < left - 1 || rect.right > right + 1);
  };
  const tableClipped = table && (clipped(table) ||
    [...table.querySelectorAll('tr,td,th,[role=row],[role=columnheader],[role=cell],[role=gridcell]')].some(clipped));
  if (!scrollable && !tableClipped) return;
  if (!tableClipped && element.matches('.document-pane .editor-shell') && element.scrollLeft > 0) {
    // 新建批注会随输入焦点横移。只有焦点所在的评论列已整个在正文视口内且足以解释额外宽度时才算正常。
    // 首次开文档时已有批注仍可能整条藏在右边，不能豁免编辑器滚动容器本身。
    const panel = element.querySelector('.editor-comment-column:focus-within')?.getBoundingClientRect();
    if (panel && panel.left >= left - 1 && panel.right <= right + 1 && scrollWidth - clientWidth <= panel.width + 1) return;
  }
  if (scrollable && style.scrollbarWidth === 'none' && !tableClipped && ![...element.children].some(clipped)) {
    // 没有原生滚动条时也可能只截到未换行的文字，文本节点没有自己的元素框。
    const range = document.createRange();
    range.selectNodeContents(element);
    if (!clipped(range)) return;
  }
  const subject = tableClipped ? table : element;
  return {
    type: 'horizontal-overflow', label: subject.getAttribute('aria-label') || subject.className || subject.localName,
    viewport: [innerWidth, innerHeight], clientWidth, scrollWidth, excess: scrollWidth - clientWidth,
    overflowX: style.overflowX, container: element.className || element.localName,
    tableWidth: tableClipped ? table.getBoundingClientRect().width : undefined,
  };
}

function inspectScene(within, geometryWithin, checkOverflow) {
  const root = within ? document.querySelector(within) : document.body;
  const visible = element => element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const bounds = element => element.getBoundingClientRect();
  // 滚动容器裁掉的部分用户看不到，重叠只按各层裁剪祖先内的可见部分计。平铺视图末行被列表视口截断时，
  // 布局盒会伸到下方工具条上，但画面上并不重叠。fixed 定位脱离祖先裁剪。
  const clippedBox = (element, box) => {
    let [left, top, right, bottom] = [box.left, box.top, box.right, box.bottom];
    for (let child = element, node = element.parentElement; node && node !== document.body && getComputedStyle(child).position !== 'fixed';
      child = node, node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const clip = node.getBoundingClientRect();
      left = Math.max(left, clip.left); top = Math.max(top, clip.top);
      right = Math.min(right, clip.right); bottom = Math.min(bottom, clip.bottom);
    }
    return { left, top, right, bottom };
  };
  const chat = geometryWithin === '.conversation-chat-surface';
  const editor = geometryWithin === '.document-pane';
  const slides = geometryWithin === '.slides-view';
  const base = geometryWithin === '.base-document';
  const slidesSubmissionPending = () => {
    const manual = document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia?._s.get('slides-manual-submission');
    return manual && (manual.submission.phase !== 'idle' || manual.queue.length > 0 || manual.pendingPresentationRevision !== null);
  };
  const layerSelector = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]' + (editor ? ',.draggable-panel,.sdp-panel' : base ? ',.base-document__csv-menu,[data-base-toolbar-panel],.base-grid-editor-popover' : '');
  const layers = [...document.querySelectorAll(layerSelector)].filter(visible);
  const separatePanels = chat ? '.app-header-right,.sidebar-chat-list,.citation-popover,.conversation-reference-hover' : '.project-overview__peek';
  const overlaySelector = '.modal-overlay,.settings-modal-overlay,.asset-preview-backdrop';
  function occludedByLayer(layer, hit) {
    const overlay = hit?.closest(overlaySelector);
    const covering = hit?.closest(layerSelector) ?? (overlay && layers.find(item => overlay.contains(item)));
    return covering && covering !== layer && !covering.contains(layer) && !layer.contains(covering);
  }
  const report = (type, element) => ({ type, label: element.getAttribute('aria-label') || element.innerText?.trim().slice(0, 65) || element.tagName });
  const geometry = [];
  const activeLayers = [];
  for (const layer of layers) {
    const box = bounds(layer);
    const hit = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    // Teleport 的 DOM 顺序与叠放顺序无关。只有实际命中另一已知浮层时，下层中心被遮挡才是预期。
    if (occludedByLayer(layer, hit)) continue;
    activeLayers.push(layer);
    if (hit && !layer.contains(hit) && !hit.contains(layer)) geometry.push(report('covered-center', layer));
    if (box.width === 0 || box.height === 0) geometry.push(report('zero-area', layer));
    if (box.left < -1 || box.top < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1) {
      geometry.push(report('outside-viewport', layer));
    }
    const menu = layer.matches('[role=menu],[role=listbox]');
    const surfaces = menu ? [...layer.querySelectorAll('[role=option],[role=menuitem],button,input,textarea')].filter(visible) : [layer];
    // 菜单内列表自己滚动。仅比较选项在菜单视口中的部分，避免把可滚出的选项误判为外层裁剪。
    const surfaceBounds = surfaces.map(item => {
      const rect = bounds(item);
      return { left: Math.max(box.left, rect.left), top: Math.max(box.top, rect.top),
        right: Math.min(box.right, rect.right), bottom: Math.min(box.bottom, rect.bottom) };
    }).filter(rect => rect.left < rect.right && rect.top < rect.bottom);
    for (let ancestor = layer.parentElement; ancestor && ancestor !== document.body; ancestor = ancestor.parentElement) {
      const clip = bounds(ancestor);
      const { overflowX, overflowY } = getComputedStyle(ancestor);
      // 下拉菜单允许边框或内边距贴到裁剪边缘。真正被截断的选项仍然报告。
      const cutX = ['clip', 'hidden'].includes(overflowX) && surfaceBounds.some(rect =>
        rect.left < clip.left - 1 || rect.right > clip.right + 1);
      const cutY = ['clip', 'hidden'].includes(overflowY) && surfaceBounds.some(rect =>
        rect.top < clip.top - 1 || rect.bottom > clip.bottom + 1);
      if (cutX || cutY) {
        geometry.push({ ...report('clipped-by-ancestor', layer), clippingAncestor: ancestor.className, axes: [cutX, cutY] });
        break;
      }
    }
  }
  // 预览面板有自己的一组可操作控件。滑入覆盖概览的工具栏属于两个并置区域之间的遮挡。
  const geometryRoots = activeLayers.length ? activeLayers : [
    document.querySelector(geometryWithin), ...[...document.querySelectorAll(separatePanels)].filter(visible),
  ];
  const checked = new Set();
  for (const geometryRoot of geometryRoots) {
    if (!geometryRoot) continue;
    for (const element of [geometryRoot, ...geometryRoot.querySelectorAll('*')]) {
      if (checked.has(element)) continue;
      checked.add(element);
      const issue = checkOverflow(element);
      if (issue) geometry.push(issue);
    }
    const controls = [...geometryRoot.querySelectorAll('button,h1,h2,h3')].filter(visible)
    .filter(element => {
      // 画布在负层级暂存排版用 DOM，标题只供位图出图，不在命令条的可交互层。
      if (geometryWithin === '.linnya-canvas' && element.closest('.canvas-raster-staging')) return false;
      const ownSurface = element.closest(`${layerSelector},${separatePanels}`);
      return !ownSurface || ownSurface === geometryRoot;
    })
    .map(element => {
      // 目录和代码工具条本来就浮在正文之上。只比较同一层的控件，标题按文字范围而非整行布局盒计。
      // 移除键覆盖渐隐的标签尾部，图片悬浮操作覆盖预览，无模型引导覆盖整个输入区。保留同层按钮间的检查，另验证实际命中和改序。
      // 展开的审阅详情会临时盖住状态栏和边缘提示。常驻审阅条仍要与方向按钮比较，收起详情也不会移走它。
      const plane = geometryWithin === '.linnya-canvas' ? element.closest('.canvas-agent-review-panel') :
        base ? (element.closest('.base-agent-review__panel,.base-grid__bottom-overlay,.base-record-detail--floating,.base-record-detail--expanded,.base-grid__floating-editor,.base-grid__cell--frozen-left,.base-grid__header-cell--frozen-left,.base-grid__cell--row-number,.base-grid__header-cell--row-number') ? (element.closest('.base-grid__cell--frozen-left,.base-grid__header-cell--frozen-left,.base-grid__cell--row-number,.base-grid__header-cell--row-number') ? 'base-frozen' : element.closest('.base-agent-review__panel,.base-grid__bottom-overlay,.base-record-detail--floating,.base-record-detail--expanded,.base-grid__floating-editor')) : null) :
        chat ? element.closest('.ai-assistant-quote-preview__pill-close,.ai-assistant-input__model-setup-overlay,.conversation-image-edit__preview,.conversation-image-draft-item__preview') : editor && element.closest('.outline-sidebar,.outline-toggle-button,.code-block-controls,.document-pane__footer-end,.editor-command-bar,[data-editor-floating-toolbar]');
      // 斜杠刚插入的空标题只有占位换行，文字范围宽度为零，需要量承接输入的标题本身。
      if (!editor || element.matches('button') || !element.textContent.trim()) return { element, plane, box: bounds(element) };
      const range = document.createRange();
      range.selectNodeContents(element);
      return { element, plane, box: bounds(range) };
    })
    .filter(({ box }) => box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth);
    for (let i = 0; i < controls.length; i++) {
      const { element, box } = controls[i];
      if (box.height === 0 || box.width === 0) geometry.push(report('zero-area', element));
      const shown = clippedBox(element, box);
      for (const other of controls.slice(i + 1)) {
        if (controls[i].plane !== other.plane || element.contains(other.element) || other.element.contains(element)) continue;
        const otherShown = clippedBox(other.element, other.box);
        const x = Math.min(shown.right, otherShown.right) - Math.max(shown.left, otherShown.left);
        const y = Math.min(shown.bottom, otherShown.bottom) - Math.max(shown.top, otherShown.top);
        if (x > 2 && y > 2) geometry.push({ ...report('visible-controls-overlap', element), other: report('', other.element).label });
      }
    }
  }

  // 自绘单选、开关的原生输入透明，用户实际操作的是可见标签。
  const fields = root ? [...root.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(el =>
    visible(el) || (el.matches('input[type="radio"],input[type="checkbox"]') && [...el.labels].some(visible))).map(el => ({
    name: el.getAttribute('aria-label') || el.labels?.[0]?.innerText || el.placeholder || el.name,
    type: el.type, value: el.type === 'password' ? undefined : el.value, checked: el.checked,
    maxLength: el.maxLength, pattern: el.pattern, invalid: el.getAttribute('aria-invalid') === 'true' || el.matches(':invalid'),
  })) : [];
  const active = document.activeElement;
  const projectFilesPanel = document.querySelector('.project-files-panel');
  const sidebarViewport = document.querySelector('[data-sidebar-scroll-viewport]');
  return {
    chat: chat && !within ? {
      pane: (() => {
        const panel = document.querySelector('.conversation-chat-surface');
        const documentPane = document.querySelector('.document-pane');
        if (!panel || !visible(panel) || bounds(panel).left >= innerWidth) return '对话收起';
        if (documentPane && visible(documentPane) && bounds(documentPane).left < innerWidth) {
          return bounds(panel).left > bounds(documentPane).left ? '右侧对话' : '左侧对话';
        }
        return panel.closest('.conversation-side-pane') ? '右侧对话' : '独立对话';
      })(),
      viewports: [...document.querySelectorAll('.conversation-host-viewport,.timeline-track,.conversation-chat-surface')]
        .map(node => [Math.round(bounds(node).x), Math.round(bounds(node).width), Math.round(node.scrollTop)]),
      images: [...document.querySelectorAll('.conversation-image-edit__preview img')].map(image => image.alt),
      expanded: [...document.querySelectorAll('.conversation-chat-surface [aria-expanded=true]')].map(node => node.classList[0]),
      selection: String(getSelection()),
    } : undefined,
    // WebGL 像素不在 DOM 中。读页面已安装的投影，把只变了卡片、选区、相机的状态也交给整窗审计。
    canvas: geometryWithin === '.linnya-canvas' && !within ? (() => {
      const page = document.querySelector('.linnya-canvas')?.__vueParentComponent?.setupState;
      const surface = page?.surface;
      if (!surface) return null;
      const snapshot = surface.session.state.snapshot.value;
      const stats = surface.readPresentationStats();
      return {
        documentId: snapshot?.documentId, sequence: snapshot?.sequence, camera: page.camera,
        cards: stats.cards, edges: stats.edges, bitmaps: stats.bitmaps, selection: page.selection,
        edge: surface.connections.selected.value?.id, hover: surface.hoveredCard.value?.id,
        editor: page.draft?.id, lockedReader: page.lockedReaderId, readonly: page.readonly,
        detail: page.detailCard?.id, integrity: surface.integrityNotice.value,
        scroll: [...document.querySelectorAll('.canvas-locked-reader *,.canvas-document-detail *')]
          .filter(node => node.scrollTop).map(node => node.scrollTop),
      };
    })() : undefined,
    // 画布内容画在 Konva 的 canvas 上，DOM 文本看不到加粗、改色和移动。按像素摘要区分画面，并带上页序、视图与选区。
    slides: slides && !within ? (() => {
      const stores = document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia?._s;
      const deck = stores?.get('slides');
      const ui = stores?.get('slides-ui');
      let hash = 2166136261;
      for (const canvas of document.querySelectorAll('.konva-slide-stage canvas')) {
        if (!canvas.width || !canvas.height) continue;
        const pixels = new Uint32Array(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.buffer);
        for (let index = 0; index < pixels.length; index += 3) hash = Math.imul(hash ^ pixels[index], 16777619);
      }
      return {
        page: deck?.currentSlideIndex, pages: deck?.slideCount, view: ui?.deckViewMode, zoom: [ui?.zoomMode, ui?.zoomLevel],
        collapsed: ui?.filmstripCollapsed, selection: (stores?.get('slides-manual-selection')?.selectedTargets ?? []).length,
        text: stores?.get('slides-editing-interaction')?.textSession.phase, canvas: (hash >>> 0).toString(16),
        status: document.querySelector('.slides-editing-command-bar__status')?.innerText,
      };
    })() : undefined,
    // 多维表格采用虚拟行列与多视图切换，记录当前视图、选区、编辑态、详情面板与滚动位置，保证整窗状态去重准确。
    base: base && !within ? (() => {
      const doc = document.querySelector('.base-document');
      if (!doc) return null;
      const activeTab = doc.querySelector('[data-view-tab-active="true"]');
      const activeCell = doc.querySelector('[role="gridcell"][data-active="true"]');
      const viewport = doc.querySelector('.base-grid__viewport');
      const board = doc.querySelector('.base-board__scroll-host');
      const detail = doc.querySelector('.base-record-detail');
      return {
        viewId: activeTab?.getAttribute('data-view-tab') ?? null,
        viewType: activeTab?.getAttribute('data-view-tab-type') ?? null,
        recordCount: doc.querySelector('[data-grid-record-count]')?.getAttribute('data-record-count') ?? null,
        visibleRows: doc.querySelectorAll('.base-grid__row[data-row-id]').length,
        groups: doc.querySelectorAll('[data-group-header]').length,
        activeCell: activeCell ? [activeCell.getAttribute('data-row-id'), activeCell.getAttribute('data-column-id')] : null,
        selectedCount: doc.querySelectorAll('[role="gridcell"][data-selected="true"]').length,
        editing: Boolean(doc.querySelector('.base-grid__cell--editing,.base-grid__cell--popover-editing') || document.querySelector('.base-grid-editor-popover')),
        detailOpen: Boolean(detail && visible(detail)),
        detailRow: detail?.getAttribute('data-detail-row-id') ?? null,
        reviewOpen: Boolean(doc.querySelector('.base-agent-review')),
        scroll: viewport ? [Math.round(viewport.scrollLeft), Math.round(viewport.scrollTop)] :
          board ? [Math.round(board.scrollLeft), Math.round(board.scrollTop)] : null,
      };
    })() : undefined,
    theme: document.documentElement.dataset.linnyaUiTheme,
    documentName: document.querySelector('.document-tab.is-active .document-tab__title')?.innerText,
    // 富文本的加粗、对齐、选区、查找高亮及横向滚动不会改变 innerText，必须保留对应的可见差异。
    editor: editor && !within ? {
      selection: String(getSelection()),
      panels: layers.map(node => {
        const rect = bounds(node);
        return [node.classList[0], Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)];
      }),
      scroll: [...document.querySelectorAll('.document-pane .editor-shell')].map(node => [node.scrollLeft, node.scrollTop]),
      blocks: [...document.querySelectorAll('.editor-main-content .root-block-outer')].map(node => [node.className,
        [...node.querySelectorAll('.editor-block, strong, em, s, mark, code, a, img, table, [style*="color"]')].map(el =>
          [el.localName, el.className, el.getAttribute('style'), el.getAttribute('data-table-style')])]),
      active: [...document.querySelectorAll('.document-pane [aria-pressed=true], [data-editor-floating-toolbar] [aria-pressed=true], .is-current, .is-active[role=option]')]
        .filter(visible).map(node => [node.className, node.getAttribute('aria-label'), node.innerText]),
    } : undefined,
    text: root?.innerText ?? '',
    focus: active ? [active.tagName, active.getAttribute('aria-label'), active.getAttribute('data-testid'), active.textContent?.trim().slice(0, 72), active.id || undefined] : null,
    focusIsVisible: Boolean(active?.isConnected && visible(active)),
    route: location.pathname + location.hash,
    layers: layers.map(layer => ({ role: layer.getAttribute('role'), label: layer.getAttribute('aria-label') || '' })),
    fields, geometry,
    // 演示稿保存在后台串行提交，回执后才换新画面；命令条上的“正在保存”有意延迟显示，直接读提交队列。
    pending: [...(root ?? document.body).querySelectorAll('[aria-busy=true],.skeleton,.linnya-loading-icon')].some(visible) ||
      Boolean(slides && slidesSubmissionPending()),
    alerts: [...(root ?? document.body).querySelectorAll('[role=alert],.settings-feedback--error')].filter(visible).map(el => el.innerText),
    sidebar: projectFilesPanel && sidebarViewport ? {
      height: bounds(projectFilesPanel).height,
      rows: [...projectFilesPanel.querySelectorAll('.tree-item')].filter(visible).length,
      bottomPadding: Number.parseFloat(getComputedStyle(sidebarViewport).paddingBottom),
      projectListMounted: Boolean(sidebarViewport.querySelector('.sidebar-project-list')),
    } : null,
    loadedFiles: performance.getEntriesByType('resource').map(entry => new URL(entry.name).pathname.slice(1)).filter(file => /\.(vue|ts)$/u.test(file)),
  };
}

export const observeExplorerScene = (cdp, within, geometryWithin) => evaluate(cdp,
  `(${inspectScene})(${JSON.stringify(within ?? null)}, ${JSON.stringify(geometryWithin)}, ${horizontalOverflow})`);

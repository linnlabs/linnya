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
    if (table?.matches('.project-conversations__table')) return;
    if (table?.matches('.project-overview__table') && innerWidth < 1280) return;
  }
  const clipped = child => {
    const rect = child.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && (rect.left < left - 1 || rect.right > right + 1);
  };
  const tableClipped = table && (clipped(table) ||
    [...table.querySelectorAll('tr,td,th,[role=row],[role=columnheader],[role=cell],[role=gridcell]')].some(clipped));
  if (!scrollable && !tableClipped) return;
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
  const layerSelector = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]';
  const layers = [...document.querySelectorAll(layerSelector)].filter(visible);
  const separatePanels = '.project-overview__peek';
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
      const ownSurface = element.closest(`${layerSelector},${separatePanels}`);
      return !ownSurface || ownSurface === geometryRoot;
    })
    .map(element => ({ element, box: bounds(element) }))
    .filter(({ box }) => box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth);
    for (let i = 0; i < controls.length; i++) {
      const { element, box } = controls[i];
      if (box.height === 0 || box.width === 0) geometry.push(report('zero-area', element));
      for (const other of controls.slice(i + 1)) {
        if (element.contains(other.element) || other.element.contains(element)) continue;
        const x = Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left);
        const y = Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top);
        if (x > 2 && y > 2) geometry.push(report('visible-controls-overlap', element));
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
    text: root?.innerText ?? '',
    focus: active ? [active.tagName, active.getAttribute('aria-label'), active.getAttribute('data-testid'), active.textContent?.trim().slice(0, 72), active.id || undefined] : null,
    focusIsVisible: Boolean(active?.isConnected && visible(active)),
    route: location.pathname + location.hash,
    layers: layers.map(layer => ({ role: layer.getAttribute('role'), label: layer.getAttribute('aria-label') || '' })),
    fields, geometry,
    pending: [...(root ?? document.body).querySelectorAll('[aria-busy=true],.skeleton,.linnya-loading-icon')].some(visible),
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

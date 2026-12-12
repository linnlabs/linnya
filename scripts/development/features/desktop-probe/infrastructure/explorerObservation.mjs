import { evaluate } from './cdpClient.mjs';

function inspectScene(within, geometryWithin) {
  const root = within ? document.querySelector(within) : document.body;
  const visible = element => element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const bounds = element => element.getBoundingClientRect();
  const layerSelector = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]';
  const layers = [...document.querySelectorAll(layerSelector)].filter(visible);
  const report = (type, element) => ({ type, label: element.getAttribute('aria-label') || element.innerText?.trim().slice(0, 65) || element.tagName });
  const geometry = [];
  for (const layer of layers) {
    const box = bounds(layer);
    if (box.width === 0 || box.height === 0) geometry.push(report('zero-area', layer));
    if (box.left < -1 || box.top < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1) {
      geometry.push(report('outside-viewport', layer));
    }
    for (let ancestor = layer.parentElement; ancestor && ancestor !== document.body; ancestor = ancestor.parentElement) {
      const clip = bounds(ancestor);
      const { overflowX, overflowY } = getComputedStyle(ancestor);
      const cutX = ['clip', 'hidden'].includes(overflowX) && (box.left < clip.left - 1 || box.right > clip.right + 1);
      const cutY = ['clip', 'hidden'].includes(overflowY) && (box.top < clip.top - 1 || box.bottom > clip.bottom + 1);
      if (cutX || cutY) {
        geometry.push(report('clipped-by-ancestor', layer));
        break;
      }
    }
  }
  const top = layers.at(-1);
  if (top) {
    const box = bounds(top);
    const center = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    if (center && !top.contains(center) && !center.contains(top)) geometry.push(report('covered-center', top));
  }
  const geometryRoot = top ?? document.querySelector(geometryWithin);
  const controls = [...(geometryRoot?.querySelectorAll('button,h1,h2,h3') ?? [])].filter(visible)
    .map(element => ({ element, box: bounds(element) }))
    .filter(({ box }) => box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth);
  for (const { element, box } of controls) {
    if (box.height === 0 || box.width === 0) geometry.push(report('zero-area', element));
  }
  for (let i = 0; i < controls.length; i++) {
    const { element, box } = controls[i];
    for (const other of controls.slice(i + 1)) {
      if (element.contains(other.element) || other.element.contains(element)) continue;
      const x = Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left);
      const y = Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top);
      if (x > 2 && y > 2) geometry.push(report('visible-controls-overlap', element));
    }
  }

  const fields = root ? [...root.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(visible).map(el => ({
    name: el.getAttribute('aria-label') || el.labels?.[0]?.innerText || el.placeholder || el.name,
    type: el.type, value: el.type === 'password' ? undefined : el.value, checked: el.checked,
    maxLength: el.maxLength, pattern: el.pattern, invalid: el.getAttribute('aria-invalid') === 'true' || el.matches(':invalid'),
  })) : [];
  const active = document.activeElement;
  const projectFilesPanel = document.querySelector('.project-files-panel');
  const sidebarViewport = document.querySelector('[data-sidebar-scroll-viewport]');
  return {
    text: root?.innerText ?? '',
    focus: active ? [active.tagName, active.getAttribute('aria-label'), active.getAttribute('data-testid'), active.textContent?.trim().slice(0, 72)] : null,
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
    } : null,
    loadedFiles: performance.getEntriesByType('resource').map(entry => new URL(entry.name).pathname.slice(1)).filter(file => /\.(vue|ts)$/u.test(file)),
  };
}

export const observeExplorerScene = (cdp, within, geometryWithin) => evaluate(cdp,
  `(${inspectScene})(${JSON.stringify(within ?? null)}, ${JSON.stringify(geometryWithin)})`);

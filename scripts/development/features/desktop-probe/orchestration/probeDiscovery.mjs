import { ProbeError } from '../definitions/probeContract.mjs';
import { menuOptionMarker, sourceMarkerPrefix } from '../functions/vueSourceEntries.mjs';
import { unwrapCdpResult } from '../infrastructure/cdpClient.mjs';
import { performAction } from './probeActions.mjs';

// 由 CDP 在 Renderer 内一次读取。DevTools 的 API 可以看见 Vue、addEventListener 和 onclick 挂的真实监听。
function collectSurface({ within, hover, markerPrefix, optionMarker }, { getEventListeners, getAccessibleName, getAccessibleRole }) {
  const root = within ? document.querySelector(within) : document.documentElement;
  if (!root) return null;
  const entries = [];
  const hoverTargets = [];
  function selectorFor(element) {
    const parent = element.parentElement;
    if (!parent) return ':root';
    const index = Array.prototype.indexOf.call(parent.children, element) + 1;
    return `${selectorFor(parent)} > :nth-child(${index})`;
  }

  for (const element of [root, ...root.querySelectorAll('*')]) {
    const sourceIds = element.getAttributeNames()
      .filter(name => name.startsWith(markerPrefix))
      .map(name => element.getAttribute(name))
      .sort();
    const listeners = Object.keys(getEventListeners(element)).sort();
    const nativeControl = element.matches('button,a[href],input:not([type=hidden]),select,textarea,summary,[contenteditable="true"]');
    const hoverTarget = hover && element.matches(hover);
    if (!sourceIds.length && !listeners.length && !nativeControl && !hoverTarget) continue;

    const box = element.getBoundingClientRect();
    const visible = box.width > 0 && box.height > 0 && element.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    const left = Math.max(0, box.left);
    const right = Math.min(innerWidth, box.right);
    const top = Math.max(0, box.top);
    const bottom = Math.min(innerHeight, box.bottom);
    const inView = visible && left < right && top < bottom;
    const point = [(left + right) / 2, (top + bottom) / 2];
    const at = inView && element.contains(document.elementFromPoint(...point)) ? point : null;
    const selector = selectorFor(element);
    if (hoverTarget && at) hoverTargets.push(selector);
    if (!sourceIds.length && !listeners.length && !nativeControl) continue;

    entries.push({
      selector, sourceIds, listeners, nativeControl, visible, inView, at,
      tag: element.localName, role: getAccessibleRole(element), name: getAccessibleName(element),
      menuValue: element.getAttribute(optionMarker), testId: element.getAttribute('data-testid'),
      opensSubmenu: element.getAttribute('aria-haspopup') === 'menu' && element.hasAttribute(optionMarker),
      menuArea: element.closest('.sidebar-project-menu-wrapper') ? 'workspace-project'
        : element.closest('.tree-item-menu-wrapper,.context-menu-container') ? 'workspace-node'
          : element.closest('.project-overview-filter__menu') ? 'overview-saved-filter' : null,
      disabled: element.matches(':disabled') || Boolean(element.closest('[inert],[aria-disabled="true"]')),
    });
  }
  return {
    entries, hoverTargets,
    documentListeners: Object.keys(getEventListeners(document)).sort(),
    windowListeners: Object.keys(getEventListeners(window)).sort(),
  };
}

async function scanSurface(cdp, options) {
  const response = await cdp.send('Runtime.evaluate', {
    expression: `(${collectSurface})(${JSON.stringify({ ...options, markerPrefix: sourceMarkerPrefix, optionMarker: menuOptionMarker })}, {
      getEventListeners, getAccessibleName, getAccessibleRole
    })`,
    includeCommandLineAPI: true,
    returnByValue: true,
  });
  const surface = unwrapCdpResult(response);
  if (!surface) throw new ProbeError('NOT_FOUND', `找不到 ${options.within}`);
  return surface;
}

export async function discoverProbeEntries(cdp, { within, hover, maxHovers = 20 } = {}) {
  const initial = await scanSurface(cdp, { within, hover });
  const visibleBefore = new Map(initial.entries.filter(entry => entry.visible).map(entry => [entry.selector, entry]));
  const hovers = [];
  for (const selector of initial.hoverTargets.slice(0, maxHovers)) {
    // 用可信鼠标输入触发 CSS :hover 和 Vue 监听，再取稳定帧。单纯派发 DOM 事件不会改变 :hover。
    const action = await performAction(cdp, { command: 'hover', target: { selector } });
    const { entries } = await scanSurface(cdp, { within });
    const revealed = entries.filter(entry => {
      const before = visibleBefore.get(entry.selector);
      return entry.visible && (!before ||
        entry.sourceIds.join() !== before.sourceIds.join() || entry.listeners.join() !== before.listeners.join());
    });
    hovers.push({ selector, at: action.at, revealed });
  }
  return {
    entries: initial.entries, documentListeners: initial.documentListeners, windowListeners: initial.windowListeners,
    hoverCandidates: initial.hoverTargets.length, hovers,
  };
}

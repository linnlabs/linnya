import { ProbeError } from '../definitions/probeContract.mjs';
import { menuOptionMarker, sourceMarkerPrefix } from '../functions/vueSourceEntries.mjs';
import { unwrapCdpResult } from '../infrastructure/cdpClient.mjs';
import { performAction } from './probeActions.mjs';

// 由 CDP 在 Renderer 内一次读取。DevTools 的 API 可以看见 Vue、addEventListener 和 onclick 挂的真实监听。
function collectSurface({ within, hover, markerPrefix, optionMarker, pilot }, { getEventListeners, getAccessibleName, getAccessibleRole }) {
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

  const markers = element => element.getAttributeNames()
      .filter(name => name.startsWith(markerPrefix))
      .map(name => element.getAttribute(name))
      .sort();
  const panel = { sidebar: '.sidebar-shell', settings: '.settings-modal-overlay', overview: '.project-overview' }[pilot];
  const appScene = pilot === 'sidebar'
    ? document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia?._s.get('layout')?.state.scene.kind
    : undefined;
  const floating = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],.asset-preview-backdrop,.project-overview-filter-button__panel,.project-overview-filter-panel,.project-overview-columns,.project-overview-suggestions,.project-overview-save,.context-menu-container';
  const triggers = new Map();
  for (const trigger of root.querySelectorAll('[aria-controls][aria-expanded="true"]')) {
    for (const id of trigger.getAttribute('aria-controls').split(/\s+/u)) triggers.set(id, trigger);
  }
  // Portal 浮层通过现有 aria-controls 回到触发器，再使用稳定的源码、表单 ID 或列表键区分同名选项。
  function triggerIdentity(trigger) {
    const source = [];
    const container = trigger.closest('.custom-select,[data-model-source-id],[data-tab-id]');
    for (let n = trigger; n && n !== container?.parentElement && source.length < 4; n = n.parentElement) {
      source.push(...markers(n));
      if (n.matches(floating)) break;
    }
    const fieldLabel = trigger.closest('.settings-row')?.querySelector('.settings-row-label')?.textContent.trim();
    // CustomSelect 的无标题可访问名称会追加当前值，不能让改选项本身产生一个新的触发器。
    const name = fieldLabel || trigger.getAttribute('title') || trigger.getAttribute('aria-label')?.split(/[:：]/u, 1)[0];
    return [source, container?.id, name,
      trigger.getAttribute(optionMarker)];
  }
  function menuTrigger(element) {
    const path = [];
    for (let layer = element.closest(floating); layer && triggers.has(layer.id);) {
      const trigger = triggers.get(layer.id);
      if (layer.contains(trigger)) break;
      path.unshift(triggerIdentity(trigger));
      layer = trigger.closest(floating);
    }
    return path.length ? path : undefined;
  }
  // Teleport 浮层脱离试点根。只让当前面板和弹出层进入队列，避免把编辑器、聊天输入等邻接表面带进来。
  function frontierInfo(element) {
    const layer = element.closest(floating);
    const owners = [];
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      owners.push(...markers(parent));
      if (parent === layer || parent.matches(panel)) break;
    }
    const project = element.closest('.project-row');
    const tree = element.closest('.tree-item');
    const input = element.matches('input,textarea');
    return {
      owners, layer: layer?.getAttribute('role') || (layer ? 'panel' : null),
      menuTrigger: menuTrigger(element),
      selectTrigger: element.matches('.select-trigger') ? triggerIdentity(element) : undefined,
      tab: element.getAttribute('data-tab-id'),
      project: project?.querySelector('.project-row-name')?.textContent.trim(),
      tree: tree && (tree.querySelector('.expand-icon') ? 'folder' : 'document'),
      inlineEditing: Boolean(tree?.classList.contains('is-renaming')),
      chatSelectionDisabled: Boolean(appScene && appScene !== 'workspace' && element.matches('.chat-list-item')),
      row: element.matches('.project-row,.tree-item'),
      divider: element.matches('.sidebar-shell__divider [role=separator]'),
      createProject: Boolean(element.closest('.create-project-content')) && element.placeholder === '请输入项目名称' && !element.value,
      emptyProject: element.matches('.empty-create-row'),
      selected: element.matches('[aria-selected=true],[aria-checked=true],[aria-pressed=true],:checked,.is-selected,.is-active,.linnya-ui-is-selected,.linnya-ui-is-active') ||
        Boolean(element.control?.checked),
      inputType: input ? element.type : undefined,
      value: input && element.type !== 'password' ? element.value : undefined,
      placeholder: input ? element.placeholder : undefined,
      readOnly: input && element.readOnly,
      kind: element.closest('[data-registration-kind]')?.getAttribute('data-registration-kind'),
      registrationRequest: Boolean(element.closest('.add-model-submit,.add-model-discover-button')),
      boardCard: Boolean(element.closest('.linnya-ui-board__card')),
      danger: element.matches('[data-variant=danger],.is-danger,.linnya-ui-is-danger,.model-visibility-provider-delete'),
    };
  }

  for (const element of [root, ...root.querySelectorAll('*')]) {
    if (panel && !element.closest(panel) && !element.closest(floating) && !element.hasAttribute(optionMarker)) continue;
    const sourceIds = markers(element);
    const listeners = Object.keys(getEventListeners(element)).sort();
    const labeledChoice = element.matches('label') && element.control?.matches('input[type=radio],input[type=checkbox]');
    const nativeControl = Boolean(labeledChoice || element.matches('button,a[href],input:not([type=hidden]),select,textarea,summary,[contenteditable="true"]'));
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
    const hit = inView ? document.elementFromPoint(...point) : null;
    const at = element.contains(hit) ? point : null;
    const selector = selectorFor(element);
    if (hoverTarget && at) hoverTargets.push(selector);
    if (!sourceIds.length && !listeners.length && !nativeControl) continue;

    entries.push({
      selector, sourceIds, listeners, nativeControl, visible, inView, at,
      selectedRadio: labeledChoice && element.control.type === 'radio' && element.control.checked ||
        element.matches('input[type=radio]:checked,[role=radio][aria-checked=true]'),
      selectedTab: element.matches('[role=tab][aria-selected=true]'),
      hitFocusedEditor: Boolean(at && hit === document.activeElement && hit.matches('.linnya-inline-input')),
      ...(panel && visible ? { context: frontierInfo(element) } : {}),
      tag: element.localName, role: labeledChoice ? element.control.type : getAccessibleRole(element),
      name: labeledChoice ? getAccessibleName(element.control) || element.innerText : getAccessibleName(element),
      menuValue: element.getAttribute(optionMarker), testId: element.getAttribute('data-testid'),
      opensSubmenu: element.getAttribute('aria-haspopup') === 'menu' && element.hasAttribute(optionMarker),
      menuArea: element.closest('.sidebar-project-menu-wrapper') ? 'workspace-project'
        : element.closest('.tree-item-menu-wrapper,.context-menu-container') ? 'workspace-node'
          : element.closest('.project-conversation-more') ? 'overview-conversation'
            : element.closest('.project-overview-filter__menu') ? 'overview-saved-filter' : null,
      disabled: element.matches(':disabled') || Boolean(labeledChoice && element.control.disabled) ||
        Boolean(element.closest('[inert],[aria-disabled="true"]')),
    });
  }
  return {
    entries, hoverTargets,
    activeTab: document.querySelector('.settings-modal-nav [aria-selected=true]')?.getAttribute('data-tab-id'),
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

export async function discoverProbeEntries(cdp, { within, hover, maxHovers = 20, pilot } = {}) {
  const initial = await scanSurface(cdp, { within, hover, pilot });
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
    entries: initial.entries, activeTab: initial.activeTab,
    documentListeners: initial.documentListeners, windowListeners: initial.windowListeners,
    hoverCandidates: initial.hoverTargets.length, hovers,
  };
}

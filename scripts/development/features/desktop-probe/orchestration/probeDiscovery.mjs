import { ProbeError } from '../definitions/probeContract.mjs';
import { menuOptionMarker, sourceMarkerPrefix } from '../functions/vueSourceEntries.mjs';
import { unwrapCdpResult } from '../infrastructure/cdpClient.mjs';
import { performAction } from './probeActions.mjs';

// 由 CDP 在 Renderer 内一次读取。DevTools 的 API 可以看见 Vue、addEventListener 和 onclick 挂的真实监听。
function collectSurface({ within, hover, markerPrefix, optionMarker, pilot, editorRegion, chatRegion, slidesRegion }, { getEventListeners, getAccessibleName, getAccessibleRole }) {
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
  const panel = { base: '.base-document,.base-grid__action-menu-layer,[data-view-tab-menu-panel],[data-view-tabs-add-panel],[data-summary-menu],[data-board-card-menu-panel],[data-file-link-menu],[data-base-toolbar-panel],.base-grid-editor-popover,.base-grid__dialog,.base-record-detail,.project-overview,.app-header-right', canvas: '.linnya-canvas,.canvas-portal-menu,.canvas-color-palette,.canvas-settings-page,.app-header-right,.sidebar-shell,.canvas-history-preview', chat: '.conversation-chat-surface,.app-header-right,.sidebar-shell,.citation-popover,.conversation-reference-hover,.context-window-usage-panel-wrapper,.image-preview-modal', editor: '.document-pane,.header-tool-panel,.draggable-panel,[data-editor-floating-toolbar],.editor-citation-popover,.table-structure-chrome,.document-reference-return,.outline-sidebar,.reading-typography-panel,.latex-input-panel,.image-resize-panel,.text-selection-link-form,.text-selection-color-panel,.ai-writing-container-horizontal,.table-size-selector,.editor-command-bar', sidebar: '.sidebar-shell', settings: '.settings-modal-overlay', overview: '.project-overview', slides: '.document-pane,.app-header-right [aria-label=更多菜单]' }[pilot];
  const appScene = pilot === 'sidebar'
    ? document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia?._s.get('layout')?.state.scene.kind
    : undefined;
  const floating = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],.asset-preview-backdrop,.project-overview-filter-button__panel,.project-overview-filter-panel,.project-overview-columns,.visibility-order-panel,.project-overview-suggestions,.project-overview-save,.context-menu-container';
  const triggers = new Map();
  for (const trigger of root.querySelectorAll('[aria-controls][aria-expanded="true"]')) {
    for (const id of trigger.getAttribute('aria-controls').split(/\s+/u)) triggers.set(id, trigger);
  }
  // 编辑器的命令条、浮层和 NodeView 各有自己的挂载点。编辑区不把旁边的对话输入带进队列。
  const editorOverlay = '.modal-overlay,.draggable-panel,[role=menu],[role=listbox],[role=dialog],[role=alertdialog],.dropdown-panel,.image-resize-panel,.latex-input-panel,.editor-citation-popover,.text-selection-link-form,.text-selection-color-panel,.table-size-selector,.shared-color-picker-panel,.table-toolbar-root';
  // 演示稿的属性浮条在舞台内，颜色面板、下拉和导出、历史弹窗移到 body，同样属于当前文稿的操作面。
  const slidesOpen = Boolean(document.querySelector('.document-pane .slides-view'));
  const slidesOverlay = '.modal-overlay,.modal-container,[role=menu],[role=listbox],[role=dialog],[role=alertdialog],.dropdown-panel,.linnya-floating-toolbar,.source-selection-prompt';
  const baseOverlay = '.modal-overlay,.modal-container,[role=menu],[role=listbox],[role=dialog],[role=alertdialog],.dropdown-panel,.base-grid__action-menu-layer,[data-view-tab-menu-panel],[data-view-tabs-add-panel],[data-summary-menu],[data-board-card-menu-panel],[data-file-link-menu],[data-base-toolbar-panel],.base-grid-editor-popover,.base-grid__dialog';
  // 从当前挂载的网格读取列 ID 到列类型的映射，供单元格按“列类型 × 状态”归类，不按 DOM 行数扩张。
  const baseColumnTypes = new Map();
  if (pilot === 'base') {
    const gridEl = document.querySelector('.base-grid');
    for (let vm = gridEl?.__vueParentComponent; vm; vm = vm.parent) {
      const cols = vm.props?.columns ?? vm.props?.tableColumns;
      if (Array.isArray(cols) && cols.length) {
        for (const col of cols) if (col?.id && col?.type) baseColumnTypes.set(col.id, col.type);
        break;
      }
    }
  }
  function baseCellSignature(element) {
    if (pilot !== 'base') return undefined;
    const cell = element.closest('[role="gridcell"][data-column-id]');
    if (!cell) return undefined;
    const colType = baseColumnTypes.get(cell.getAttribute('data-column-id')) ?? 'unknown';
    const editing = cell.classList.contains('base-grid__cell--editing') || cell.classList.contains('base-grid__cell--popover-editing');
    const readonly = cell.getAttribute('aria-readonly') === 'true';
    const hasContent = Boolean(cell.textContent?.trim() || cell.querySelector('img,[aria-checked="true"],input:checked'));
    const state = editing ? 'editing' : readonly ? 'readonly' : hasContent ? 'filled' : 'empty';
    return `${colType}:${state}`;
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
  function frontierInfo(element, chatHover) {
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
      baseCell: baseCellSignature(element),
      baseIntent: pilot === 'base' && (element.closest('.base-grid-gen__dialog-submit,[data-generation-run],[data-generation-retry]') ||
        /^gen:(run|retry|stop|configure)$/u.test(element.getAttribute(optionMarker) ?? '')) ? 'model' : undefined,
      chatTarget: chatRegion && element.matches(chatRegion),
      chatHover,
      editorLabel: editorRegion && (element.getAttribute('data-linnya-tooltip') || element.title ||
        element.classList[0] || element.closest('.chart-surface,.chart-edit-modal')?.classList[0]),
      editorIntent: editorRegion && element.closest('.ai-icon,.ai-writing-submit-button,.table-toolbar-ai-fill,.ai-quote-button,.review-setup-view .action-area') ? 'model' : undefined,
      // 图片预览和尺寸选择器根只拦截冒泡，实际操作在网格单元、开关和关闭按钮上。
      editorEventBoundary: editorRegion && element.matches('.image-preview-modal img,.table-size-selector'),
      editorRepeated: editorRegion && element.matches('.symbol-palette .active,.citation-tab.active,.timeline-handle,.is-current'),
      editorTarget: editorRegion && Boolean(element.closest(editorRegion) || element.closest(editorOverlay)),
      // 从被引用面板跳到 Markdown 后，标题栏与浮层都属于别的文档，不再算演示稿入口。
      slidesTarget: slidesRegion && slidesOpen && Boolean(element.closest(slidesRegion) || element.closest(slidesOverlay)) &&
        !(element.hasAttribute(optionMarker) && !slidesMenuArea(element)),
      // 缩放与宽度手柄只响应指针拖动；交给 AI 的提交会启动模型运行。
      slidesDrag: slidesRegion && element.matches('.slides-manual-resize-handle'),
      // 属性浮条上的颜色、填充、尺寸、排列和更多都用同一个共享菜单按钮组件，源码位置相同，按 data-property 区分。
      slidesProperty: slidesRegion ? (element.closest('.slides-element-font-menu') ? 'fontSize-option'
        : element.closest('.slides-element-property-toolbar [data-property]')?.getAttribute('data-property')) : undefined,
      slidesIntent: slidesRegion && element.matches('.source-selection-prompt__submit') ? 'model' : undefined,
      editorSubmenu: editorRegion && Boolean(element.closest('.custom-select__submenu,[role=menu] [role=menu]')),
      editorHover: editorRegion && element.matches('.outline-toggle-button,.editor-citation-popover,.chart-surface__actions,.annotation-panel,.table-structure-handle,.bibliography-entry'),
      editorDrag: editorRegion && element.matches('.timeline-handle,.image-container .resize-handle'),
      editorInput: editorRegion && element.matches('.latex-panel-textarea') ? 'formula' : undefined,
      editorField: editorRegion && element.closest('.chart-edit-modal__grid,.chart-edit-modal__source-host,.custom-language-select')?.classList[0],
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
      // 接受或拒绝都会消耗待审修订，必须在新分叉继续探测其余互斥入口。
      danger: Boolean(editorRegion && element.matches('.revision-toolbar button,.revision-global-toolbar button')) ||
        element.matches('[data-variant=danger],.is-danger,.linnya-ui-is-danger,.model-visibility-provider-delete'),
    };
  }

  function editorMenuArea(element) {
    if (element.closest('.slash-menu-wrapper')) return 'editor-slash';
    if (element.closest('.block-action-menu-wrapper')) return 'editor-block';
    if (element.closest('.table-structure-menu')) return 'editor-table';
    return null;
  }

  // 选项值在不同菜单里可能重名（缩略图与浮条都有“创建副本”），按所属菜单分开记账。演示稿的菜单都是手动模式的
  // CustomSelect，没有 aria-controls 可回溯触发器，只能按菜单名和产品声明的选项值认。子菜单的入口项没有声明值，
  // 跟随同一菜单里其他选项的归属；一项都认不出的菜单（对话输入的添加菜单等）不属于演示稿。
  function baseMenuArea(element) {
    if (!element.hasAttribute(optionMarker)) return null;
    if (element.closest('[data-column-menu-panel]')) return 'base-column';
    if (element.closest('[data-row-menu-panel]')) return 'base-row';
    if (element.closest('[data-view-tab-menu-panel]')) return 'base-view-tab';
    if (element.closest('[data-view-tabs-add-panel]')) return 'base-view-add';
    if (element.closest('[data-summary-menu]')) return 'base-summary';
    if (element.closest('[data-board-card-menu-panel]')) return 'base-board-card';
    if (element.closest('[data-file-link-menu]')) return 'base-file-link';
    const menu = element.closest('[role=menu],[role=listbox]');
    const has = value => menu?.querySelector(`[${optionMarker}="${value}"]`);
    if (has('36') && has('56') && has('88')) return 'base-row-height';
    return null;
  }
  function canvasMenuArea(element) {
    if (!element.hasAttribute(optionMarker)) return null;
    const menu = element.closest('[role=menu],[role=listbox]');
    const has = value => menu?.querySelector(`[${optionMarker}="${value}"]`);
    if (has('shortcuts')) return 'canvas-zoom';
    if (has('tree-keyboard')) return 'canvas-layout';
    if (has('card') || has('titles')) return 'canvas-settings';
    if (has('label') || has('reverse') || has('direction:none') || has('direction-none') || has('shape-curve')) return 'canvas-edge';
    // 标题栏和文件树也用相同的弹出菜单，不能把宿主的文档类型或添加附件算在画布卡片上。
    if (['new', 'copy', 'fit-selection', 'front', 'left', 'distribute-x', 'grid'].some(has) ||
      /^(tag|status):/u.test(element.getAttribute(optionMarker))) return 'canvas-card';
    return null;
  }
  function slidesValueArea(value) {
    if (/^(?:export-(?:pptx|images)|document-(?:history|backlinks))$/u.test(value)) return 'slides-header';
    if (value === 'fit' || /^\d+$/u.test(value)) return 'slides-zoom';
    if (value.startsWith('text-align:')) return 'slides-alignment';
    if (/^(?:arrange|layer):/u.test(value)) return 'slides-arrange';
    if (value === 'copy' || value === 'duplicate') return 'slides-more';
    return null;
  }
  function slidesMenuArea(element) {
    const menu = element.closest('[role=menu],[role=listbox]');
    if (!menu) return null;
    if (menu.getAttribute('aria-label') === '幻灯片操作') return 'slides-thumbnail';
    // 字号列表的数字值与缩放档位重叠，必须先按所在列表区分。
    if (element.closest('.slides-element-font-menu')) return 'slides-font-size';
    const own = slidesValueArea(element.getAttribute(optionMarker) ?? '');
    if (own) return own;
    for (const option of menu.querySelectorAll(`[${optionMarker}]`)) {
      const area = slidesValueArea(option.getAttribute(optionMarker));
      if (area) return area;
    }
    return null;
  }

  for (const element of [root, ...root.querySelectorAll('*')]) {
    if (panel && !element.closest(panel) && !element.closest(floating) &&
        !(pilot === 'editor' ? element.closest(editorOverlay) : pilot === 'slides' ? element.closest(slidesOverlay) : pilot === 'base' ? element.closest(baseOverlay) : element.hasAttribute(optionMarker))) continue;
    const sourceIds = markers(element);
    const listeners = Object.keys(getEventListeners(element)).sort();
    const labeledChoice = element.matches('label') && element.control?.matches('input[type=radio],input[type=checkbox]');
    const nativeControl = Boolean(labeledChoice || element.matches('button,a[href],input:not([type=hidden]),select,textarea,summary,[contenteditable="true"]'));
    const hoverTarget = hover && element.matches(hover);
    const chatHover = chatRegion && element.matches('.agent-choice-trigger');
    if (!sourceIds.length && !listeners.length && !nativeControl && !hoverTarget && !chatHover) continue;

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
    if (!sourceIds.length && !listeners.length && !nativeControl && !chatHover) continue;

    entries.push({
      selector, sourceIds, listeners, nativeControl, visible, inView, at,
      selectedRadio: labeledChoice && element.control.type === 'radio' && element.control.checked ||
        element.matches('input[type=radio]:checked,[role=radio][aria-checked=true]'),
      selectedTab: element.matches('[role=tab][aria-selected=true]'),
      // 演示稿行内文字编辑器打开时已获得焦点，再点或右键其中文字只移动光标，没有界面变化是正常的。
      hitFocusedEditor: Boolean(at && (hit === document.activeElement && hit.matches('.linnya-inline-input') ||
        Boolean(element.closest('.slides-inline-text-editor')?.contains(document.activeElement)))),
      ...(panel && visible ? { context: frontierInfo(element, chatHover) } : {}),
      tag: element.localName, role: labeledChoice ? element.control.type : getAccessibleRole(element),
      name: labeledChoice ? getAccessibleName(element.control) || element.innerText : getAccessibleName(element),
      menuValue: element.getAttribute(optionMarker), testId: element.getAttribute('data-testid'),
      opensSubmenu: element.getAttribute('aria-haspopup') === 'menu' && element.hasAttribute(optionMarker),
      menuArea: pilot === 'base' ? baseMenuArea(element) : pilot === 'canvas' ? canvasMenuArea(element) : pilot === 'editor' ? editorMenuArea(element) : pilot === 'slides' ? slidesMenuArea(element) : element.closest('.sidebar-project-menu-wrapper') ? 'workspace-project'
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

export async function discoverProbeEntries(cdp, { within, hover, maxHovers = 20, pilot, editorRegion, chatRegion, slidesRegion } = {}) {
  const initial = await scanSurface(cdp, { within, hover, pilot, editorRegion, chatRegion, slidesRegion });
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

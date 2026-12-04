import { isObjectLike } from '@linnya/foundation';
import { computed, onUnmounted, ref, shallowRef, watch, type Ref } from 'vue';
import { hasRenderVirtualizationTransactionMeta } from '../../../../features/RenderVirtualization';
import {
  findEditorPageScrollContainer,
  findTableHorizontalScrollContainer,
  getTableDomElement,
  measureTableColumnWidths,
  measureTablePositionMetrics,
  measureTableRowHeights,
  type PageScrollContainer,
  type PointMetrics,
  type RectMetrics,
  type TableCoordinateHeaderEditor,
} from './tableCoordinateHeaderMetrics';

export interface TableCoordinateHeaderEventEditor extends TableCoordinateHeaderEditor {
  on?: (eventName: 'transaction', handler: (payload: unknown) => void) => void;
  off?: (eventName: 'transaction', handler: (payload: unknown) => void) => void;
}

export interface UseTableCoordinateHeaderControllerOptions {
  visible: Ref<boolean>;
  tableInfo: Ref<unknown>;
  editor: Ref<TableCoordinateHeaderEventEditor | null | undefined>;
  getCellRect: (editor: TableCoordinateHeaderEditor, cellDocPos: number) => RectMetrics | null;
  /** 坐标头所在内容层（编辑器滚动内容里的 .scroll-content-wrapper）；样式按它的原点换算为 absolute 坐标。 */
  layerElement?: Readonly<Ref<HTMLElement | null>>;
  debug?: (message: string, payload?: unknown) => void;
}

interface TransactionLike {
  getMeta: (key: unknown) => unknown;
  docChanged?: boolean;
  selectionSet?: boolean;
}

const EMPTY_TABLE_RECT: RectMetrics = { left: 0, top: 0, width: 0, height: 0 };
const EMPTY_POINT: PointMetrics = { left: 0, top: 0 };



function isHTMLElement(value: unknown): value is HTMLElement {
  return typeof HTMLElement !== 'undefined' && value instanceof HTMLElement;
}

function readTablePos(tableInfo: unknown): number | null {
  if (!isObjectLike(tableInfo)) return null;
  const pos = tableInfo.pos;
  return typeof pos === 'number' && Number.isFinite(pos) ? pos : null;
}

function readTransaction(payload: unknown): TransactionLike | null {
  if (!isObjectLike(payload)) return null;
  const transaction = payload.transaction;
  if (!isObjectLike(transaction)) return null;
  const getMeta = transaction.getMeta;
  if (typeof getMeta !== 'function') return null;

  return {
    getMeta: (key: unknown) => getMeta.call(transaction, key),
    docChanged: transaction.docChanged === true,
    selectionSet: transaction.selectionSet === true,
  };
}

function requestFrame(callback: FrameRequestCallback): number {
  if (typeof requestAnimationFrame === 'function') {
    return requestAnimationFrame(callback);
  }
  return window.setTimeout(() => callback(performance.now()), 16);
}

function cancelFrame(id: number): void {
  if (typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(id);
    return;
  }
  window.clearTimeout(id);
}

/**
 * 表格坐标轴控制器。
 *
 * 中文说明：
 * - 只管理坐标轴测量状态与 DOM/PM 监听生命周期；
 * - 不渲染 UI，不直接依赖 Pinia；
 * - 使用 sessionId 隔离旧 rAF / MutationObserver 回调，避免虚拟化 hydrate/dehydrate 期间旧回调污染新表格。
 */
export function useTableCoordinateHeaderController(
  options: UseTableCoordinateHeaderControllerOptions
) {
  const columnWidths = ref<number[]>([]);
  const rowHeights = ref<number[]>([]);
  const tableRect = ref<RectMetrics>({ ...EMPTY_TABLE_RECT });
  const scrollLeft = ref(0);
  const scrollTop = ref(0);
  const containerRect = ref<PointMetrics>({ ...EMPTY_POINT });
  const tableScrollContainerRect = ref<PointMetrics>({ ...EMPTY_POINT });
  const layerOrigin = ref<PointMetrics>({ ...EMPTY_POINT });
  const scrollPaddingTop = ref(0);
  const editorShellScrollbarHeight = ref(0);
  const editorShellBottomInViewport = ref(0);
  const tableVisibleWidth = ref(0);
  const tableTopInContainer = ref(0);
  const tableScrollContainer = shallowRef<HTMLElement | null>(null);

  const currentSessionId = ref(0);
  const tableElement = computed(() => {
    const editor = options.editor.value;
    const tablePos = readTablePos(options.tableInfo.value);
    return editor && tablePos !== null ? getTableDomElement(editor, tablePos) : null;
  });

  let pageScrollContainer: PageScrollContainer | null = null;
  let subscribedEditor: TableCoordinateHeaderEventEditor | null = null;
  let domObserver: MutationObserver | null = null;
  let sizeObserver: ResizeObserver | null = null;
  let rafId: number | null = null;
  let measureRequested = false;
  let lastRequestSource = 'init';
  let lastTableRect: RectMetrics | null = null;

  const dlog = (message: string, payload?: unknown): void => {
    options.debug?.(message, payload);
  };

  const cancelPendingFrame = (): void => {
    if (rafId === null) return;
    cancelFrame(rafId);
    rafId = null;
  };

  const measureTablePosition = (): void => {
    const editor = options.editor.value;
    const tablePos = readTablePos(options.tableInfo.value);
    if (!editor || tablePos === null) return;

    const tableDom = getTableDomElement(editor, tablePos);
    if (!tableDom) {
      console.warn('[TableCoordinateHeaders] Table DOM node not found at position:', tablePos);
      return;
    }

    // 每次测量都同步滚动位置：表格横向滚动可能发生在监听重建期间（例如进入 AI 模式新增输出列后
    // 编辑器把选区滚进视野），只靠 scroll 事件会错过，列标的 translateX 就停在旧值。
    updateScrollPosition();

    const metrics = measureTablePositionMetrics({
      tableDom,
      pageScrollContainer,
      tableScrollContainer: tableScrollContainer.value,
      previousRect: lastTableRect,
    });

    // 与表格同一时刻测量内容层原点：两者一起随滚动平移，换算出的相对位置与滚动无关。
    const layer = options.layerElement?.value ?? null;
    if (layer) {
      const layerRect = layer.getBoundingClientRect();
      layerOrigin.value = { left: layerRect.left, top: layerRect.top };
    }
    if (isHTMLElement(pageScrollContainer)) {
      scrollPaddingTop.value = Number.parseFloat(getComputedStyle(pageScrollContainer).paddingTop) || 0;
    }
    containerRect.value = metrics.containerRect;
    tableTopInContainer.value = metrics.tableTopInContainer;
    editorShellScrollbarHeight.value = metrics.editorShellScrollbarHeight;
    editorShellBottomInViewport.value = metrics.editorShellBottomInViewport;
    if (metrics.tableVisibleWidth !== null) {
      tableVisibleWidth.value = metrics.tableVisibleWidth;
    }
    if (metrics.tableScrollContainerRect) {
      tableScrollContainerRect.value = metrics.tableScrollContainerRect;
    }

    dlog('measureTablePosition', {
      rect: metrics.tableRect,
      containerRect: containerRect.value,
      delta: metrics.delta,
      tableVisibleWidth: tableVisibleWidth.value,
    });

    tableRect.value = metrics.tableRect;
    lastTableRect = metrics.tableRect;
  };

  const measureColumnWidths = (): void => {
    const startedAt = performance.now?.() ?? Date.now();
    const editor = options.editor.value;
    const tablePos = readTablePos(options.tableInfo.value);
    if (!editor || tablePos === null) return;

    const widths = measureTableColumnWidths({
      editor,
      tablePos,
      getCellRect: options.getCellRect,
      debug: dlog,
    });
    if (!widths) return;

    columnWidths.value = widths;
    const endedAt = performance.now?.() ?? Date.now();
    dlog('measureColumnWidths complete', {
      count: widths.length,
      durationMs: +(endedAt - startedAt).toFixed(2),
    });
  };

  const measureRowHeights = (): void => {
    const startedAt = performance.now?.() ?? Date.now();
    const editor = options.editor.value;
    const tablePos = readTablePos(options.tableInfo.value);
    if (!editor || tablePos === null) return;

    const heights = measureTableRowHeights({
      editor,
      tablePos,
      getCellRect: options.getCellRect,
      debug: dlog,
    });
    if (!heights) return;

    rowHeights.value = heights;
    const endedAt = performance.now?.() ?? Date.now();
    dlog('measureRowHeights complete', {
      count: heights.length,
      durationMs: +(endedAt - startedAt).toFixed(2),
    });
  };

  const performMeasurement = (): void => {
    const startedAt = performance.now?.() ?? Date.now();
    dlog('performMeasurement start', { source: lastRequestSource });
    measureTablePosition();
    measureColumnWidths();
    measureRowHeights();
    measureRequested = false;
    const endedAt = performance.now?.() ?? Date.now();
    dlog('performMeasurement end', { durationMs: +(endedAt - startedAt).toFixed(2) });
  };

  const requestMeasurement = (source = 'unknown', sessionId: number | null = null): void => {
    dlog('requestMeasurement called', {
      source,
      sessionId,
      currentSessionId: currentSessionId.value,
      measureRequested,
      rafActive: rafId !== null,
    });

    if (sessionId !== null && sessionId !== currentSessionId.value) {
      dlog('requestMeasurement ignored: session mismatch', {
        requestSession: sessionId,
        currentSession: currentSessionId.value,
      });
      return;
    }

    lastRequestSource = source;
    scheduleFrame('full');
  };

  /**
   * 下一帧只排一个测量任务：整体重测（位置、滚动、列宽、行高）优先于只重算位置。
   * 已有任务时只提升级别、不取消重排——以前滚动 / 选区事务会取消已排好的整体重测，
   * 且 measureRequested 停在 true，之后文档变化触发的重测全部被跳过，坐标头留在旧值。
   */
  const scheduleFrame = (level: 'position' | 'full'): void => {
    if (level === 'full') measureRequested = true;
    if (rafId !== null) return;
    const frameSessionId = currentSessionId.value;
    rafId = requestFrame(() => {
      rafId = null;
      if (frameSessionId !== currentSessionId.value) {
        dlog('requestAnimationFrame cancelled: session changed');
        measureRequested = false;
        return;
      }
      if (measureRequested) {
        dlog('frame: full measurement', { source: lastRequestSource });
        performMeasurement();
      } else {
        dlog('frame: position only');
        measureTablePosition();
      }
    });
  };

  const updateScrollPosition = (): void => {
    if (tableScrollContainer.value) {
      const prev = scrollLeft.value;
      scrollLeft.value = tableScrollContainer.value.scrollLeft;
      if (prev !== scrollLeft.value) {
        dlog('updateScrollPosition (horizontal)', { prev, new: scrollLeft.value });
      }
    }

    if (pageScrollContainer) {
      const prev = scrollTop.value;
      scrollTop.value = !isHTMLElement(pageScrollContainer)
        ? (window.pageYOffset || document.documentElement.scrollTop)
        : pageScrollContainer.scrollTop;
      if (prev !== scrollTop.value) {
        dlog('updateScrollPosition (vertical)', { scrollTop: scrollTop.value });
      }

      if (isHTMLElement(pageScrollContainer)) {
        const pageRect = pageScrollContainer.getBoundingClientRect();
        containerRect.value = { left: pageRect.left, top: pageRect.top };
      }
    }
  };

  const handleScroll = (): void => {
    dlog('handleScroll event');
    scheduleFrame('position');
  };

  const handleResize = (): void => {
    dlog('window resize');
    requestMeasurement('window-resize');
  };

  const findPageScrollContainer = (): PageScrollContainer | null => {
    return findEditorPageScrollContainer(options.editor.value);
  };

  const findTableScrollContainer = (): HTMLElement | null => {
    const editor = options.editor.value;
    const tablePos = readTablePos(options.tableInfo.value);
    return editor && tablePos !== null ? findTableHorizontalScrollContainer(editor, tablePos, dlog) : null;
  };

  const cleanupDomObserver = (): void => {
    sizeObserver?.disconnect();
    sizeObserver = null;
    if (!domObserver) return;
    dlog('cleanupDomObserver');
    domObserver.disconnect();
    domObserver = null;
  };

  const setupDomObserver = (): void => {
    cleanupDomObserver();
    if (typeof MutationObserver === 'undefined') return;

    const editor = options.editor.value;
    const tablePos = readTablePos(options.tableInfo.value);
    if (!editor || tablePos === null) return;

    const tableDom = getTableDomElement(editor, tablePos);
    if (!tableDom) return;

    const observerSessionId = currentSessionId.value;
    dlog('setupDomObserver: starting', { sessionId: observerSessionId });

    domObserver = new MutationObserver(() => {
      if (observerSessionId !== currentSessionId.value) {
        dlog('DOM Mutation ignored: session mismatch', {
          observerSessionId,
          currentSessionId: currentSessionId.value,
        });
        return;
      }

      dlog('DOM Mutation observed, immediate measurement.');
      remeasureNextFrame(observerSessionId);
    });

    // 列宽拖动改 col 的 style；共用表格呈现的分级退让改 table 的 data-table-fit（内边距、长文本最小宽度随之变化）；宽表格切换改 data-table-wide。
    domObserver.observe(tableDom, {
      attributes: true,
      attributeFilter: ['style', 'data-table-fit', 'data-table-wide'],
      subtree: true,
    });

    // 表格尺寸变化（换行、行高、按内容分列后的重新分配、宽表格改变根块可用宽度）不一定伴随属性变化，用尺寸观察兜底。
    if (typeof ResizeObserver !== 'undefined') {
      const table = tableDom.querySelector('table') ?? tableDom;
      sizeObserver = new ResizeObserver(() => remeasureNextFrame(observerSessionId));
      sizeObserver.observe(table);
      if (tableScrollContainer.value && tableScrollContainer.value !== table) {
        sizeObserver.observe(tableScrollContainer.value);
      }
    }
  };

  /** 下一帧重新测量位置、列宽与行高；会话切换后的旧回调直接丢弃。 */
  const remeasureNextFrame = (observerSessionId: number): void => {
    if (observerSessionId !== currentSessionId.value) return;
    lastRequestSource = 'dom-change';
    scheduleFrame('full');
  };

  const cleanupListeners = (): void => {
    if (pageScrollContainer) {
      pageScrollContainer.removeEventListener('scroll', handleScroll);
      pageScrollContainer = null;
    }

    if (tableScrollContainer.value) {
      tableScrollContainer.value.removeEventListener('scroll', handleScroll);
      tableScrollContainer.value = null;
    }

    window.removeEventListener('resize', handleResize);

    if (subscribedEditor?.off) {
      subscribedEditor.off('transaction', handleTransaction);
      subscribedEditor = null;
    }

    cancelPendingFrame();
    measureRequested = false;
  };

  const setupListeners = (): void => {
    cleanupListeners();

    pageScrollContainer = findPageScrollContainer();
    tableScrollContainer.value = findTableScrollContainer();

    dlog('setupListeners', {
      hasPageScrollContainer: !!pageScrollContainer,
      hasTableScrollContainer: !!tableScrollContainer.value,
    });

    if (pageScrollContainer) {
      pageScrollContainer.addEventListener('scroll', handleScroll, { passive: true });
    }

    if (tableScrollContainer.value) {
      tableScrollContainer.value.addEventListener('scroll', handleScroll, { passive: true });
    }

    window.addEventListener('resize', handleResize);

    const editor = options.editor.value;
    if (editor?.on) {
      editor.on('transaction', handleTransaction);
      subscribedEditor = editor;
    }
  };

  const refreshTableDomBindings = (): void => {
    if (tableScrollContainer.value) {
      tableScrollContainer.value.removeEventListener('scroll', handleScroll);
      tableScrollContainer.value = null;
    }

    tableScrollContainer.value = findTableScrollContainer();
    if (tableScrollContainer.value) {
      tableScrollContainer.value.addEventListener('scroll', handleScroll, { passive: true });
    }

    setupDomObserver();
  };

  function handleTransaction(payload: unknown): void {
    const transaction = readTransaction(payload);
    if (!transaction) return;

    const isColumnResized = transaction.getMeta('columnResized');
    const isRenderVirtualizationChanged = hasRenderVirtualizationTransactionMeta(transaction);
    dlog('handleTransaction', {
      isColumnResized,
      isRenderVirtualizationChanged,
      docChanged: transaction.docChanged,
      selectionSet: transaction.selectionSet,
    });

    if (isRenderVirtualizationChanged) {
      refreshTableDomBindings();
      requestMeasurement('render-virtualization');
      return;
    }

    if (transaction.docChanged || isColumnResized) {
      requestMeasurement('transaction');
    } else if (transaction.selectionSet) {
      handleScroll();
    }
  }

  const resetMeasurementState = (): void => {
    columnWidths.value = [];
    rowHeights.value = [];
    tableRect.value = { ...EMPTY_TABLE_RECT };
    tableScrollContainerRect.value = { ...EMPTY_POINT };
    tableVisibleWidth.value = 0;
    tableTopInContainer.value = 0;
    lastTableRect = null;
  };

  const restartSession = (source: string, clearState: boolean): void => {
    currentSessionId.value += 1;
    dlog('Session restarted', { source, sessionId: currentSessionId.value });

    cleanupListeners();
    cleanupDomObserver();
    if (clearState) {
      resetMeasurementState();
    }

    if (!options.visible.value) return;
    setupListeners();
    setupDomObserver();
    requestMeasurement(source, currentSessionId.value);
  };

  watch(
    () => options.visible.value,
    (visible) => {
      dlog('watch visible', { visible });
      if (visible) {
        restartSession('visible-watch', false);
        return;
      }
      restartSession('hidden-watch', true);
    },
    { immediate: true }
  );

  watch(
    () => options.tableInfo.value,
    () => {
      dlog('watch tableInfo changed');
      if (!options.visible.value) return;
      restartSession('table-context-watch', false);
    },
    { deep: true }
  );

  // Editor 实例本身包含完整 ProseMirror view/state/doc 图，禁止 deep: true 递归遍历。
  watch(
    () => options.editor.value,
    () => {
      dlog('watch editor reference changed');
      if (!options.visible.value) return;
      restartSession('table-context-watch', false);
    }
  );

  onUnmounted(() => {
    dlog('onUnmounted');
    currentSessionId.value += 1;
    cleanupListeners();
    cleanupDomObserver();
  });

  return {
    columnWidths,
    rowHeights,
    tableRect,
    scrollLeft,
    scrollTop,
    containerRect,
    tableScrollContainerRect,
    layerOrigin,
    scrollPaddingTop,
    editorShellScrollbarHeight,
    editorShellBottomInViewport,
    tableVisibleWidth,
    tableTopInContainer,
    tableScrollContainer,
    tableElement,
    measureTablePosition,
    requestMeasurement,
  };
}

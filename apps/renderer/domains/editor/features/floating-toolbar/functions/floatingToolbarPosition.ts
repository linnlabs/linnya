/**
 * 选区浮动工具条定位计算。
 *
 * 与编辑器内其他锚定浮层保持同一约束语义：
 * - 边界取真实编辑区容器（.editor-shell / .document-pane）与视口交集，不写死标签栏高度；
 * - 若文档窗格底部存在可见命令条，按其实测顶边收拢下沿，不写死底部预留；
 * - 优先放在目标上方，上方空间不足时翻转到选区下方；上下都放不下时贴编辑区上沿留安全边距，不侵入标签栏。
 */

import { resolveEditorScrollRoot } from '../../../ui/runtime/resolveEditorScrollRoot';

export interface FloatingToolbarRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface FloatingToolbarSize {
  readonly width: number;
  readonly height: number;
}

export interface FloatingToolbarPlacementInput {
  readonly selectionRect: FloatingToolbarRect;
  /** 可选的首选上方锚定区（例如整张表格外框，上方空间充足时放在整表上方，不遮挡单元格）。 */
  readonly preferredAboveRect?: FloatingToolbarRect | null;
  readonly boundaryRect: FloatingToolbarRect;
  readonly toolbarSize: FloatingToolbarSize;
  readonly gap?: number;
  readonly preferredAboveGap?: number;
  readonly margin?: number;
}

export const FLOATING_TOOLBAR_DEFAULT_GAP = 8;
/** 表格列柄骑在表格上边框并向外探出 6px（见 TableStructureChrome HANDLE.outset），放整表上方时留出该间隙。 */
export const FLOATING_TOOLBAR_TABLE_ABOVE_GAP = FLOATING_TOOLBAR_DEFAULT_GAP + 6;
export const FLOATING_TOOLBAR_DEFAULT_MARGIN = 8;

function isPositiveRect(rect: DOMRect | null | undefined): rect is DOMRect {
  return !!rect && rect.width > 0 && rect.height > 0;
}

/** 读取当前编辑器对应的可见编辑区边界；无布局信息时回退到浏览器视口。 */
export function readEditorViewportBoundary(editorDom: Element | null | undefined): FloatingToolbarRect {
  const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;

  const container = resolveEditorScrollRoot(editorDom) ?? editorDom?.closest?.('.document-pane') ?? null;
  const containerRect = container?.getBoundingClientRect();
  const hasContainer = isPositiveRect(containerRect);

  const left = hasContainer ? Math.max(0, containerRect.left) : 0;
  const top = hasContainer ? Math.max(0, containerRect.top) : 0;
  const right = hasContainer
    ? (viewportWidth > 0 ? Math.min(viewportWidth, containerRect.right) : containerRect.right)
    : viewportWidth;
  let bottom = hasContainer
    ? (viewportHeight > 0 ? Math.min(viewportHeight, containerRect.bottom) : containerRect.bottom)
    : viewportHeight;

  // 若文档窗格底部存在可见格式命令条，按其实测上沿收拢可翻转底边，避免翻转后互相覆盖。
  const pane = editorDom?.closest?.('.document-pane') ?? null;
  const commandBar = pane?.querySelector?.('.document-pane__command-bar') ?? null;
  const commandBarRect = commandBar?.getBoundingClientRect();
  if (isPositiveRect(commandBarRect) && commandBarRect.top > top && commandBarRect.top < bottom) {
    bottom = commandBarRect.top;
  }

  return { left, top, right, bottom };
}

/** 优先读取已挂载浮动工具条的真实布局尺寸；首次挂载前或无布局环境（如 jsdom）回退到估算尺寸。 */
export function readMeasuredFloatingToolbarSize(
  fallback: FloatingToolbarSize,
  toolbarElement?: HTMLElement | null,
): FloatingToolbarSize {
  const target = toolbarElement ?? document.querySelector<HTMLElement>('[data-editor-floating-toolbar]');
  if (target) {
    const width = target.offsetWidth;
    const height = target.offsetHeight;
    if (width > 0 && height > 0) {
      return { width, height };
    }
  }
  return fallback;
}

export function resolveFloatingToolbarPosition(input: FloatingToolbarPlacementInput): { top: number; left: number } {
  const {
    selectionRect,
    preferredAboveRect = null,
    boundaryRect,
    toolbarSize,
    gap = FLOATING_TOOLBAR_DEFAULT_GAP,
    preferredAboveGap = gap,
    margin = FLOATING_TOOLBAR_DEFAULT_MARGIN,
  } = input;

  const minLeft = boundaryRect.left + margin;
  const hasHorizontalBound = boundaryRect.right > boundaryRect.left;
  const maxLeft = hasHorizontalBound
    ? Math.max(minLeft, boundaryRect.right - margin - toolbarSize.width)
    : selectionRect.left;
  const left = Math.min(Math.max(selectionRect.left, minLeft), maxLeft);

  const minTop = boundaryRect.top + margin;
  const hasVerticalBound = boundaryRect.bottom > boundaryRect.top;
  const maxBottom = hasVerticalBound ? boundaryRect.bottom - margin : Number.POSITIVE_INFINITY;

  // 1) 若指定了首选上方区域（如整张表），且其上方在编辑区内放得下，优先放在该区域上方。
  if (preferredAboveRect) {
    const abovePreferred = preferredAboveRect.top - preferredAboveGap - toolbarSize.height;
    if (abovePreferred >= minTop) {
      return { top: abovePreferred, left };
    }
  }

  // 2) 其次尝试放在当前选区上方。
  const aboveSelection = selectionRect.top - gap - toolbarSize.height;
  if (aboveSelection >= minTop) {
    return { top: aboveSelection, left };
  }

  // 3) 上方放不下时翻转到选区下方。
  const belowSelection = selectionRect.bottom + gap;
  if (belowSelection + toolbarSize.height <= maxBottom) {
    return { top: belowSelection, left };
  }

  // 4) 上下都放不下（例如选区高度撑满编辑区）时贴编辑区上沿安全边距，绝不侵入顶部标签栏。
  return { top: minTop, left };
}

import { computed, ref } from 'vue';
import { canDockOutlineInLeftMargin } from '../functions/outlineFloatingGeometry';

const hasHeadings = ref(false);
const outlineReady = ref(false);
const outlineHandleHovered = ref(false);
const outlineHandleFocused = ref(false);
const outlinePanelHovered = ref(false);
const outlinePanelFocused = ref(false);
const outlineHostLeft = ref(0);
const outlineHostTop = ref(0);
const outlineHostWidth = ref(0);
const outlineHostHeight = ref(0);
const outlineContentLeftOffset = ref(0);
const outlineHostGeometryReady = ref(false);
/** 当前文档窗口左侧留白是否放得下目录面板；放不下时固定的目录也不常驻，免得长期压住正文。 */
const outlineMarginDockable = computed(() => canDockOutlineInLeftMargin({ contentLeftOffset: outlineContentLeftOffset.value }));

export interface OutlineHostGeometry {
  left: number;
  top: number;
  width: number;
  height: number;
  contentLeftOffset: number;
}

const outlinePreviewVisible = computed(() => (
  outlineHandleHovered.value ||
  outlineHandleFocused.value ||
  outlinePanelHovered.value ||
  outlinePanelFocused.value
));

export function setOutlineHasHeadings(value: boolean): void {
  if (hasHeadings.value !== value) {
    hasHeadings.value = value;
  }

  if (!outlineReady.value) {
    outlineReady.value = true;
  }
}

export function resetOutlinePresence(): void {
  hasHeadings.value = false;
  outlineReady.value = false;
  resetOutlineInteractionState();
  resetOutlineHostGeometry();
}

export function setOutlineHandleHovered(value: boolean): void {
  outlineHandleHovered.value = value;
}

export function setOutlineHandleFocused(value: boolean): void {
  outlineHandleFocused.value = value;
}

export function setOutlinePanelHovered(value: boolean): void {
  outlinePanelHovered.value = value;
}

export function setOutlinePanelFocused(value: boolean): void {
  outlinePanelFocused.value = value;
}

export function resetOutlineInteractionState(): void {
  outlineHandleHovered.value = false;
  outlineHandleFocused.value = false;
  outlinePanelHovered.value = false;
  outlinePanelFocused.value = false;
}

export function setOutlineHostGeometry(value: OutlineHostGeometry): void {
  outlineHostLeft.value = value.left;
  outlineHostTop.value = value.top;
  outlineHostWidth.value = value.width;
  outlineHostHeight.value = value.height;
  outlineContentLeftOffset.value = value.contentLeftOffset;
  outlineHostGeometryReady.value = true;
}

export function resetOutlineHostGeometry(): void {
  outlineHostLeft.value = 0;
  outlineHostTop.value = 0;
  outlineHostWidth.value = 0;
  outlineHostHeight.value = 0;
  outlineContentLeftOffset.value = 0;
  outlineHostGeometryReady.value = false;
}

export function useOutlineRuntimeState() {
  return {
    hasHeadings,
    outlineReady,
    outlinePreviewVisible,
    outlineHostLeft,
    outlineHostTop,
    outlineHostWidth,
    outlineHostHeight,
    outlineContentLeftOffset,
    outlineHostGeometryReady,
    outlineMarginDockable,
    setHasHeadings: setOutlineHasHeadings,
    setHandleHovered: setOutlineHandleHovered,
    setHandleFocused: setOutlineHandleFocused,
    setPanelHovered: setOutlinePanelHovered,
    setPanelFocused: setOutlinePanelFocused,
    setHostGeometry: setOutlineHostGeometry,
    resetPresence: resetOutlinePresence,
    resetInteractionState: resetOutlineInteractionState,
    resetHostGeometry: resetOutlineHostGeometry,
  };
}

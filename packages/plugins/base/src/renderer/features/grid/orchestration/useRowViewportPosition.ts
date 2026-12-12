import { shallowRef, type Ref } from 'vue';
import {
  reconcileNativeScrollTop,
  scrollRowViewport,
  type RowScrollGeometry,
} from '../functions/rowPositionMapping';

export function useRowViewportPosition(
  geometry: Ref<RowScrollGeometry>,
  viewport: Ref<HTMLElement | null | undefined>
) {
  const logicalScrollTop = shallowRef(0);
  const physicalScrollTop = shallowRef(0);
  // 程序写入后原生滚动才回报，回声不能覆盖精确的逻辑行位置。
  let lastSyncedPhysicalScrollTop = 0;

  function applyLogicalScrollTop(next: number): void {
    const { logical, physical } = scrollRowViewport(geometry.value, viewport.value, next);
    logicalScrollTop.value = logical;
    lastSyncedPhysicalScrollTop = physical;
    physicalScrollTop.value = physical;
  }

  function syncNativeScrollTop(scrollTop: number): void {
    const state = reconcileNativeScrollTop({
      geometry: geometry.value,
      currentLogicalScrollTop: logicalScrollTop.value,
      lastSyncedPhysicalScrollTop,
      actualPhysicalScrollTop: scrollTop,
    });
    logicalScrollTop.value = state.logicalScrollTop;
    physicalScrollTop.value = state.physicalScrollTop;
    if (state.syncedFromNative) lastSyncedPhysicalScrollTop = state.physicalScrollTop;
  }

  return { logicalScrollTop, physicalScrollTop, applyLogicalScrollTop, syncNativeScrollTop };
}

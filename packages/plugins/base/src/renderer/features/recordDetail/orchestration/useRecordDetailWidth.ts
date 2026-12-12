import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue';
import {
  RECORD_DETAIL_WIDTH,
  RECORD_DETAIL_WIDTH_STEP,
  clampDetailWidth,
  parseStoredDetailWidth,
  shouldDetailFloat,
  widthAfterDrag,
} from '../functions/detailWidth';

/** 每位查看者一份，所有表共用；只是阅读偏好，不需要跨设备，宿主侧同类界面状态也放本机存储。 */
const STORAGE_KEY = 'linnya.base.recordDetail.width';

/**
 * 详情栏宽度：左缘把手拖动或键盘调整，松手后记到本机；并按所在横向区的宽度决定并排还是浮起。
 * 浮起判断跟着宽度变，所以不能再用固定断点的容器查询（容器查询里不能用变量）。
 */
export function useRecordDetailWidth(panel: Ref<HTMLElement | null>, expanded: () => boolean) {
  const width = ref(parseStoredDetailWidth(window.localStorage.getItem(STORAGE_KEY)));
  const areaWidth = ref<number | null>(null);
  const resizing = ref(false);
  let drag: { pointerId: number; startX: number; startWidth: number } | null = null;
  let observer: ResizeObserver | null = null;

  const floating = computed(
    () => !expanded() && areaWidth.value !== null && shouldDetailFloat(areaWidth.value, width.value)
  );

  function persist(): void {
    window.localStorage.setItem(STORAGE_KEY, String(width.value));
  }

  function setWidth(next: number): void {
    width.value = clampDetailWidth(next);
    persist();
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0 || !(event.currentTarget instanceof HTMLElement)) return;
    // 不让按下时选中文字；捕获指针后拖出把手也继续跟手。
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag = { pointerId: event.pointerId, startX: event.clientX, startWidth: width.value };
    resizing.value = true;
  }

  function onPointerMove(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return;
    width.value = widthAfterDrag(drag.startWidth, drag.startX, event.clientX);
  }

  function onPointerEnd(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag = null;
    resizing.value = false;
    persist();
  }

  // 把手在左缘：左箭头变宽，右箭头变窄；Home / End 到最窄 / 最宽。
  function onKeydown(event: KeyboardEvent): void {
    const next =
      event.key === 'ArrowLeft'
        ? width.value + RECORD_DETAIL_WIDTH_STEP
        : event.key === 'ArrowRight'
          ? width.value - RECORD_DETAIL_WIDTH_STEP
          : event.key === 'Home'
            ? RECORD_DETAIL_WIDTH.min
            : event.key === 'End'
              ? RECORD_DETAIL_WIDTH.max
              : null;
    if (next === null) return;
    event.preventDefault();
    setWidth(next);
  }

  function resetWidth(): void {
    setWidth(RECORD_DETAIL_WIDTH.initial);
  }

  // 面板根节点带 v-if（没有行时不渲染），所以跟着节点挂上、换掉再接观察，而不是只在组件挂载时接一次。
  watch(
    panel,
    element => {
      observer?.disconnect();
      observer = null;
      // 观察的是详情所在的横向区（网格与详情的父容器），它的宽度不随详情宽度变化。
      const area = element?.parentElement;
      // jsdom 组件测试没有 ResizeObserver（同 BaseBoardView）；量不到区宽时按并排处理。
      if (!area || typeof ResizeObserver === 'undefined') return;
      areaWidth.value = area.clientWidth;
      observer = new ResizeObserver(entries => {
        const entry = entries[entries.length - 1];
        if (entry) areaWidth.value = entry.contentRect.width;
      });
      observer.observe(area);
    },
    { immediate: true, flush: 'post' }
  );

  onBeforeUnmount(() => {
    observer?.disconnect();
    observer = null;
  });

  return {
    width,
    floating,
    resizing,
    bounds: RECORD_DETAIL_WIDTH,
    onPointerDown,
    onPointerMove,
    onPointerEnd,
    onKeydown,
    resetWidth,
  };
}

import { onBeforeUnmount, shallowRef } from 'vue';

/**
 * 文件页、对话页表格共用的拖动列宽：与 Excel 一致，每列都是固定宽度，拖某列右边界只改这一列，
 * 右边的列整体跟着平移，分隔线始终在指针下。拖动中只改草稿，松手才写回列配置（持久化），
 * 避免每一帧都写本机偏好。
 */
export function useProjectOverviewColumnResize<K extends string>(input: {
  /** 列当前宽度（不含草稿）；列不存在时返回 undefined。 */
  readonly width: (id: K) => number | undefined;
  readonly clamp: (id: K, width: number) => number;
  readonly commit: (id: K, width: number) => void;
}) {
  const draftWidths = shallowRef<Partial<Record<K, number>>>({});
  let cleanup: (() => void) | null = null;

  function start(event: PointerEvent, id: K): void {
    if (event.button !== 0) return;
    const startWidth = input.width(id);
    if (startWidth === undefined) return;
    event.preventDefault();
    const handle = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    handle?.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const onMove = (moveEvent: PointerEvent) => {
      const draft: Partial<Record<K, number>> = {};
      draft[id] = input.clamp(id, startWidth + moveEvent.clientX - startX);
      draftWidths.value = draft;
    };
    const onUp = () => {
      const width = draftWidths.value[id];
      if (width !== undefined) input.commit(id, width);
      draftWidths.value = {};
      cleanup?.();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    document.body.classList.add('project-overview-is-resizing');
    cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.classList.remove('project-overview-is-resizing');
      cleanup = null;
    };
  }

  onBeforeUnmount(() => cleanup?.());

  return { draftWidths, start };
}

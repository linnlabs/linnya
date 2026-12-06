import { useAnchoredPosition } from '@linnya/renderer-ui';
import { computed, nextTick, onBeforeUnmount, ref, type Ref } from 'vue';

/** 表单子菜单需要保留正在输入/拖动的草稿；不能沿用选项菜单「离开即关」的焦点规则。 */
export function useCustomColorSubmenu(options: {
  readonly trigger: Readonly<Ref<HTMLButtonElement | null>>;
  readonly panel: Readonly<Ref<HTMLElement | null>>;
  /** 色板外框：子菜单贴着它的左右外沿展开。 */
  readonly surface: Readonly<Ref<HTMLElement | null>>;
  readonly disabled: Readonly<Ref<boolean>>;
  readonly reset: () => void;
}) {
  const open = ref(false);
  let pinned = false;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  // 横向取整个色板、纵向取“自定义颜色”这一行：子菜单贴着色板外沿 4px，顶边与这一行对齐，右侧放不下翻到左侧。
  const anchor = computed(() => {
    const surface = options.surface.value;
    const row = options.trigger.value;
    if (!surface || !row) return null;
    return {
      contextElement: row,
      getBoundingClientRect: () => {
        const outer = surface.getBoundingClientRect();
        const line = row.getBoundingClientRect();
        return new DOMRect(outer.left, line.top, outer.width, line.height);
      },
    };
  });
  const { style, update } = useAnchoredPosition({
    anchor,
    floating: options.panel,
    open,
    // 与其他菜单一样以窗口为界：两侧都放不下时平移进窗口，可以盖住色板，取消／返回入口始终可见。
    placement: { side: 'right', align: 'start', gap: 4 },
  });
  function keepOpen(): void {
    if (closeTimer !== null) clearTimeout(closeTimer);
    closeTimer = null;
  }
  function close(returnFocus = false): void {
    keepOpen();
    pinned = false;
    open.value = false;
    if (returnFocus) options.trigger.value?.focus({ preventScroll: true });
  }
  function scheduleClose(): void {
    keepOpen();
    closeTimer = setTimeout(() => {
      closeTimer = null;
      if (!pinned && !options.panel.value?.contains(document.activeElement)) close();
    }, 200);
  }
  async function show(focus = false): Promise<void> {
    if (options.disabled.value) return;
    keepOpen();
    if (!open.value) {
      options.reset();
      open.value = true;
    }
    if (!focus) return;
    pinned = true;
    await nextTick();
    // 等位置写上再聚焦：聚焦会把滚动容器带到焦点处，位置未定时可能滚到左上角。
    await update();
    options.panel.value?.focus({ preventScroll: true });
  }
  function handleRowKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowRight') { event.preventDefault(); void show(true); }
    if (event.key === 'Escape' && open.value) {
      event.preventDefault(); event.stopPropagation(); close(true);
    }
  }
  onBeforeUnmount(keepOpen);
  return { open, style, show, close, keepOpen, scheduleClose, handleRowKeydown };
}

import { nextTick, shallowRef } from 'vue';

export interface ImagePreviewTarget {
  readonly src: string;
  readonly alt: string;
  readonly sourceElement: HTMLElement | null;
}

/**
 * 共用图片弹窗靠 is-visible 的切换，从缩略图展开、关闭时缩回原处。
 * 直接挂载成可见或关闭时卸载，两段过渡都没有机会播放。
 * 表里的图片格很多，弹窗在第一次预览时才挂载，之后保留，打开和关闭只切换可见性。
 */
export function useGridImagePreview() {
  const target = shallowRef<ImagePreviewTarget | null>(null);
  const visible = shallowRef(false);
  async function open(next: ImagePreviewTarget): Promise<void> {
    const mounted = target.value !== null;
    target.value = next;
    // 首次挂载时弹窗以不可见状态创建，下一拍再打开，它才会播放展开过渡。
    if (!mounted) await nextTick();
    visible.value = true;
  }
  function close(): void {
    visible.value = false;
  }
  return { target, visible, open, close };
}

import { watch } from 'vue';
import { createCanvasViewMemory } from '../features/viewMemory';
import type { CanvasSurfaceViewMemoryOptions } from './definitions/canvasSurfaceComposition';

/**
 * 打开文档并回到本机记住的视口，首次打开则适配全部卡片；之后每次平移缩放都记下来。
 * 返回关闭画布时调用的收尾：停止记录并立即写入最后位置。
 */
export async function openCanvasSurfaceAtRememberedView({
  options,
  base,
  rendering,
  isApplyingOpeningCamera,
}: CanvasSurfaceViewMemoryOptions): Promise<() => void> {
  const { session, state, report, readAppearance } = base;
  const { kernel } = rendering;
  const viewMemory = createCanvasViewMemory(options.documentId);
  try {
    kernel.setAppearance(readAppearance());
    // 有记忆视口时在首次装入元素前就位，首帧直接按记忆视口排卡面；无记忆时由 displayProjection 的 beforeFirstElements 在装入前完成全板适配。
    const remembered = viewMemory.read();
    if (remembered) {
      kernel.setCamera(remembered);
      state.setCamera(kernel.readCamera());
    }
    await session.open(options.documentId);
  } catch (failure) {
    report(failure);
  }
  const stopRemembering = watch(
    state.camera,
    camera => {
      if (!isApplyingOpeningCamera?.()) viewMemory.remember(camera);
    },
    { flush: 'sync' }
  );
  return () => {
    stopRemembering();
    viewMemory.flush();
  };
}

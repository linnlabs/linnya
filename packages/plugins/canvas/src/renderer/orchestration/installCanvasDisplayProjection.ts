import { createTimer } from '@linnya/renderer-ui';
import { nextTick, watch } from 'vue';
import type { CanvasCard, CanvasElement } from '@plugin/canvas/shared';
import type { CanvasKernel, CanvasAppearance } from '../kernel';
import type { CanvasDocumentProjection, CanvasDocumentSession } from '../features/canvasDocument';
import type { useCanvasPreferencesStore } from '../features/materialSetting';
import type { CanvasSurfacePorts, CanvasViewportSize } from '../definitions/canvasSurface';
import { canvasProjectionMotion } from '../functions/canvasProjectionMotion';
import { installCanvasResolutionObserver } from './installCanvasResolutionObserver';

/** 尺寸停止变化这么久后，让 kernel 把绘图缓冲收回到精确尺寸。 */
const RESIZE_SETTLE_MS = 200;

function installCanvasSnapshotProjection(options: {
  readonly session: Pick<CanvasDocumentSession, 'state'>;
  readonly kernel: Pick<CanvasKernel, 'setElements'>;
  readonly raster: { refresh(): void };
  readonly ports: Pick<CanvasSurfacePorts, 'refreshReferences'>;
  readonly report: (failure: unknown) => void;
  readonly beforeFirstElements?: (elements: readonly CanvasElement[]) => void;
  readonly waitForFirstElements?: Promise<void>;
}) {
  let installed = false,
    disposed = false,
    waitingForFirst = Boolean(options.waitForFirstElements),
    pending: CanvasDocumentProjection | null = null;
  const project = (projection: CanvasDocumentProjection) => {
    const snapshot = projection.snapshot;
    if (!installed) {
      installed = true;
      options.beforeFirstElements?.(snapshot.elements);
    }
    options.kernel.setElements(snapshot.elements, canvasProjectionMotion(projection));
    options.raster.refresh();
    const cards = snapshot.elements.filter(
      (element): element is CanvasCard => element.type !== 'edge'
    );
    void options.ports.refreshReferences?.(cards).catch(options.report);
  };
  if (options.waitForFirstElements) {
    void options.waitForFirstElements.then(() => {
      waitingForFirst = false;
      if (disposed || !pending) return;
      const next = pending;
      pending = null;
      project(next);
    });
  }
  const stop = watch(
    options.session.state.projection,
    projection => {
      if (!projection) return;
      if (!installed && waitingForFirst) {
        pending = projection;
        return;
      }
      project(projection);
    },
    { flush: 'sync' }
  );
  return () => {
    disposed = true;
    pending = null;
    stop();
  };
}

/** 已提交场景、当前身份、主题与窗口尺寸共同投影到kernel；不承担用户提交。 */
export function installCanvasDisplayProjection(options: {
  readonly host: HTMLElement;
  readonly session: Pick<CanvasDocumentSession, 'state'>;
  readonly kernel: Pick<
    CanvasKernel,
    'setDocumentTitles' | 'setThumbnailCards' | 'setElements' | 'setAppearance' | 'resize'
  >;
  readonly raster: { refresh(): void };
  readonly readAppearance: () => CanvasAppearance;
  readonly preferences: ReturnType<typeof useCanvasPreferencesStore>;
  readonly ports: CanvasSurfacePorts;
  readonly report: (failure: unknown) => void;
  readonly refreshEditorInk?: () => void;
  readonly beforeFirstElements?: (elements: readonly CanvasElement[]) => void;
  readonly waitForFirstElements?: Promise<void>;
  readonly viewportChanged: (size: CanvasViewportSize) => void;
}) {
  let scheduled = false,
    disposed = false;
  const stopContent = options.ports.subscribeContent?.(failure => {
    if (failure) {
      options.report(failure);
      return;
    }
    // 同批引用变化等本轮视图更新后一起读取，标题与缩略图使用同一份最新投影。
    if (scheduled) return;
    scheduled = true;
    void nextTick(() => {
      scheduled = false;
      if (disposed) return;
      if (options.ports.readDocumentTitles)
        options.kernel.setDocumentTitles(options.ports.readDocumentTitles());
      const cards =
        options.session.state.snapshot.value?.elements.filter(
          (element): element is CanvasCard => element.type !== 'edge'
        ) ?? [];
      if (options.ports.readThumbnailCards)
        options.kernel.setThumbnailCards(options.ports.readThumbnailCards(cards));
      options.raster.refresh();
    });
  });
  const stopSnapshot = installCanvasSnapshotProjection(options);
  const appearance = () => {
    options.kernel.setAppearance(options.readAppearance());
    options.refreshEditorInk?.();
    options.raster.refresh();
  };
  const stopAppearance = watch(() => options.preferences.preferences, appearance);
  const settle = createTimer();
  const settled = () => {
    options.kernel.resize(options.host.clientWidth, options.host.clientHeight, devicePixelRatio);
  };
  const resized = () => {
    const size = { width: options.host.clientWidth, height: options.host.clientHeight };
    // 侧栏收放等布局过渡里每帧来一次：告诉 kernel 尺寸还在变，不必每帧重新分配绘图缓冲；
    // 停下后再按精确尺寸调一次。
    options.kernel.resize(size.width, size.height, devicePixelRatio, true);
    options.viewportChanged(size);
    options.raster.refresh();
    settle.start(settled, RESIZE_SETTLE_MS);
  };
  const observer = new ResizeObserver(resized);
  observer.observe(options.host);
  const stopResolution = installCanvasResolutionObserver(resized);
  // 根外观属性也包含Host字体抗锯齿设置；观察同批属性，不依赖Host私有常量。
  const theme = new MutationObserver(appearance);
  theme.observe(document.documentElement, { attributes: true });
  return () => {
    disposed = true;
    settle.cancel();
    stopContent?.();
    stopSnapshot();
    stopAppearance();
    observer.disconnect();
    stopResolution();
    theme.disconnect();
  };
}

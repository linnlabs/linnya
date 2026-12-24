// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, expect, it, vi } from 'vitest';
import type { CanvasCamera, CanvasElement } from '@plugin/canvas/shared';
import { CanvasTextCardSchema, createCanvasPlainTextDocument } from '@plugin/canvas/shared';
import type { CanvasKernel, CanvasKernelIntent } from '../../kernel';
import { createPixiCanvasKernel } from '../../kernel';
import type { CanvasSurfacePorts } from '../../definitions/canvasSurface';
import { createCanvasViewMemory } from '../../features/viewMemory';
import { createCanvasSurface } from '../createCanvasSurface';

vi.mock('../../kernel', () => ({ createPixiCanvasKernel: vi.fn() }));
vi.mock('../../functions/readCanvasChrome', () => ({
  readCanvasChrome: () => ({
    accent: 0x347b45,
    background: 0xf2f3ee,
    ink: 0x252c27,
    label: 0x626b61,
  }),
}));

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function prepareBrowser() {
  setActivePinia(createPinia());
  vi.stubGlobal(
    'ResizeObserver',
    class implements ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    'matchMedia',
    (media: string): MediaQueryList =>
      Object.assign(new EventTarget(), {
        media,
        matches: false,
        onchange: null,
        addListener() {},
        removeListener() {},
      })
  );
}

function createCard(id: string, y: number): CanvasElement {
  return CanvasTextCardSchema.parse({
    id,
    type: 'text',
    schemaVersion: 1,
    revision: 1,
    order: id,
    locked: false,
    color: 'white',
    createdBy: { kind: 'user', conversationId: null, runId: null },
    updatedBy: { kind: 'user', conversationId: null, runId: null },
    createdAt: 0,
    updatedAt: 0,
    x: 0,
    y,
    width: 280,
    height: 120,
    parentId: null,
    data: { contentVersion: 1, heightMode: 'fixed', content: createCanvasPlainTextDocument(id) },
  });
}

function createHosts() {
  const host = document.createElement('div'),
    editorHost = document.createElement('div'),
    stagingHost = document.createElement('div');
  document.body.append(host, editorHost, stagingHost);
  return { host, editorHost, stagingHost };
}

function createPorts(elements: readonly CanvasElement[]): CanvasSurfacePorts {
  return {
    document: {
      read: async documentId => ({
        schemaVersion: 1,
        documentId,
        sequence: 0,
        elements: [...elements],
      }),
      commit: async () => {
        throw new Error('unexpected commit');
      },
      undo: async () => {
        throw new Error('unexpected undo');
      },
      changes: async documentId => ({
        kind: 'snapshot',
        snapshot: { schemaVersion: 1, documentId, sequence: 0, elements: [...elements] },
      }),
      editing: async () => undefined,
      close: async () => undefined,
      subscribe: () => () => undefined,
    },
    createEditor: () => {
      throw new Error('unexpected editor');
    },
    markDirty() {},
    subscribeRestored: () => () => {},
    createContent: async () => document.createElement('div'),
    openCard: async () => {},
  };
}

function mockRecordingKernel(viewport: { width: number; height: number }) {
  let camera: CanvasCamera = { x: 0, y: 0, zoom: 1 };
  let sendIntent: ((intent: CanvasKernelIntent) => void) | undefined;
  const setElements = vi.fn();
  const setCamera = vi.fn((next: CanvasCamera) => {
    camera = { ...next };
  });

  vi.mocked(createPixiCanvasKernel).mockImplementation(async options => {
    sendIntent = intent => options.onIntent?.(intent);
    const canvas = document.createElement('canvas');
    Object.defineProperty(canvas, 'clientWidth', { value: viewport.width, configurable: true });
    Object.defineProperty(canvas, 'clientHeight', { value: viewport.height, configurable: true });
    options.host.append(canvas);
    const kernel: CanvasKernel = {
      canvas,
      setElements,
      setCamera,
      readCamera: () => ({ ...camera }),
      animateCamera: next => {
        camera = { ...next };
      },
      finishTransitions() {},
      readDisplayPosition: () => null,
      isMoving: () => false,
      readDraggedIds: () => [],
      readRenderStatus: () => ({ limited: false, phase: 'ready', message: null }),
      readResolution: () => 1,
      setSelection() {},
      readSelection: () => [],
      setEditingCard() {},
      setSelectionFrame() {},
      hasBitmap: () => false,
      readRasterReceipt: () => null,
      setDragPreview() {},
      setResizePreview() {},
      clearDragPreview() {},
      setBrush() {},
      setDragHints() {},
      setBitmap: () => false,
      setRasterTiles: () => false,
      setRasterScope() {},
      finishRasterFade() {},
      readSettledRaster: () => null,
      closeRasterSource() {},
      invalidateBitmaps() {},
      setDocumentTitles() {},
      setThumbnailCards() {},
      setRasterAwaited() {},
      setSelectedEdge() {},
      setHoveredCard() {},
      setHoveredEdge() {},
      setTagNames() {},
      hitTest: () => null,
      hitTestEdge: () => null,
      readCard: () => null,
      visibleCards: () => [],
      renderableCards: () => [],
      rasterCards: () => [],
      readVisibleCardRegions: () => [],
      readMissingBitmapRegions: () => [],
      readEdgeGeometry: () => null,
      readStats: (): ReturnType<CanvasKernel['readStats']> => ({
        cards: 0,
        edges: 0,
        bitmaps: 0,
        bitmapBytes: 0,
        bitmapSourceBytes: 0,
        renders: 0,
        bitmapBudgetBytes: 0,
        rasterTiles: 0,
        fadingCards: 0,
        retiringBytes: 0,
        retiringTiles: 0,
        sceneTransitions: 0,
        cameraTransition: false,
        viewportCards: 0,
        renderableCards: 0,
        rasterCards: 0,
        identityPages: 0,
        identityEntries: 0,
        identityBytes: 0,
        identityCanvasBytes: 0,
        identityPageUpdates: 0,
        identityActiveLabels: 0,
        estimatedTextureBytes: 0,
        textureBudgetBytes: 0,
        lineMeshBuilds: 0,
        visibleEdges: 0,
        spatialCards: 0,
        spatialCells: 0,
        spatialLargeCards: 0,
        spatialCachedCells: 0,
        spatialCellCapacity: 0,
        spatialCandidateCards: 0,
        spatialQueryCards: 0,
        spatialHitCandidates: 0,
        spatialCellBuilds: 0,
      }),
      setAppearance() {},
      resize() {},
      fit() {},
      screenToWorld: point => point,
      worldToScreen: point => point,
      captureImage: async () => {
        throw new Error('unexpected capture');
      },
      press() {},
      destroy() {
        canvas.remove();
      },
    };
    return kernel;
  });

  return {
    setElements,
    setCamera,
    readCamera: () => ({ ...camera }),
    sendIntent: (intent: CanvasKernelIntent) => sendIntent?.(intent),
  };
}

it('首次打开等浮层量到遮挡高度后再一次定位，与适应视图一致且不先错位渲染', async () => {
  prepareBrowser();
  const k = mockRecordingKernel({ width: 660, height: 864 });
  const elements = Array.from({ length: 12 }, (_, index) => createCard(`c${index + 1}`, index * 160));
  let chromeMounted = false;
  let releaseChrome = () => {};
  const chromeReady = new Promise<void>(resolve => {
    releaseChrome = resolve;
  });
  const readChromeInsets = () =>
    chromeMounted
      ? { top: 52, right: 0, bottom: 56, left: 0 }
      : { top: 0, right: 0, bottom: 0, left: 0 };

  const surface = await createCanvasSurface(
    { ...createHosts(), documentId: 'doc-first', readChromeInsets, chromeReady },
    createPorts(elements)
  );
  try {
    // 浮层未挂入 DOM 前不把卡片先放到旧相机位置，杜绝先放好再跳一下。
    expect(k.setElements).not.toHaveBeenCalled();
    expect(k.setCamera).not.toHaveBeenCalled();

    chromeMounted = true;
    releaseChrome();
    await chromeReady;
    await Promise.resolve();

    expect(k.setElements).toHaveBeenCalledTimes(1);
    expect(k.setCamera).toHaveBeenCalledTimes(1);
    const openingCamera = surface.camera.value;
    // 首帧自动适配不应在用户未动过视角时写盘污染视图记忆。
    expect(createCanvasViewMemory('doc-first').read()).toBeNull();

    surface.fit();
    expect(surface.camera.value).toEqual(openingCamera);
  } finally {
    surface.destroy();
  }
});

it('首次打开等待浮层期间用户已移动视角时，不再用自动适配覆盖用户相机', async () => {
  prepareBrowser();
  const k = mockRecordingKernel({ width: 660, height: 864 });
  const elements = [createCard('c1', 0), createCard('c2', 1800)];
  let releaseChrome = () => {};
  const chromeReady = new Promise<void>(resolve => {
    releaseChrome = resolve;
  });
  const surface = await createCanvasSurface(
    {
      ...createHosts(),
      documentId: 'doc-moved',
      readChromeInsets: () => ({ top: 52, right: 0, bottom: 56, left: 0 }),
      chromeReady,
    },
    createPorts(elements)
  );
  try {
    const userCamera: CanvasCamera = { x: 123, y: -45, zoom: 0.75 };
    k.setCamera(userCamera);
    await k.sendIntent({ kind: 'camera', camera: userCamera });
    expect(surface.camera.value).toEqual(userCamera);

    releaseChrome();
    await chromeReady;
    await Promise.resolve();

    expect(k.setElements).toHaveBeenCalledTimes(1);
    expect(surface.camera.value).toEqual(userCamera);
  } finally {
    surface.destroy();
  }
});

it('已有保存视角的文档首帧直接回到记忆位置，不受浮层等待影响', async () => {
  prepareBrowser();
  const k = mockRecordingKernel({ width: 660, height: 864 });
  const savedCamera: CanvasCamera = { x: 88, y: -140, zoom: 1.25 };
  const memory = createCanvasViewMemory('doc-remembered');
  memory.remember(savedCamera);
  memory.flush();

  const neverChrome = new Promise<void>(() => {});
  const surface = await createCanvasSurface(
    {
      ...createHosts(),
      documentId: 'doc-remembered',
      readChromeInsets: () => ({ top: 52, right: 0, bottom: 56, left: 0 }),
      chromeReady: neverChrome,
    },
    createPorts([createCard('c1', 0), createCard('c2', 1800)])
  );
  try {
    expect(k.setElements).toHaveBeenCalledTimes(1);
    expect(surface.camera.value).toEqual(savedCamera);
  } finally {
    surface.destroy();
  }
});

it('等待浮层就绪前销毁表面时，延迟兑现不再访问已释放的 kernel', async () => {
  prepareBrowser();
  const k = mockRecordingKernel({ width: 660, height: 864 });
  let releaseChrome = () => {};
  const chromeReady = new Promise<void>(resolve => {
    releaseChrome = resolve;
  });
  const surface = await createCanvasSurface(
    {
      ...createHosts(),
      documentId: 'doc-disposed',
      readChromeInsets: () => ({ top: 52, right: 0, bottom: 56, left: 0 }),
      chromeReady,
    },
    createPorts([createCard('c1', 0)])
  );
  surface.destroy();
  releaseChrome();
  await chromeReady;
  await Promise.resolve();
  expect(k.setElements).not.toHaveBeenCalled();
  expect(k.setCamera).not.toHaveBeenCalled();
});

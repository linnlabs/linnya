// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import type { JsonValue } from '@app/schemas';
import { createEmbeddedMarkdownEditor } from '@plugin/renderer/embeddedMarkdownEditor';
import type { CanvasKernel, CanvasKernelIntent } from '../../kernel';
import { createPixiCanvasKernel } from '../../kernel';
import type { CanvasSurfacePorts } from '../../definitions/canvasSurface';
import { createCanvasSurface } from '../createCanvasSurface';
import { canvasText } from '../../features/localization';
import { canvasStatusItems } from '../../functions/canvasStatusItems';
import {
  CanvasCardSchema,
  CanvasSectionCardSchema,
  CanvasTextCardSchema,
  createCanvasPlainTextDocument,
  type CanvasCardId,
  type CanvasElement,
} from '@plugin/canvas/shared';

const assembly = vi.hoisted(() => ({ facadeFailure: null as Error | null }));
vi.mock('../../kernel', () => ({ createPixiCanvasKernel: vi.fn() }));
vi.mock('../createCanvasSurfaceFacade', async importOriginal => {
  const actual = await importOriginal<typeof import('../createCanvasSurfaceFacade')>();
  return {
    createCanvasSurfaceFacade: (...args: Parameters<typeof actual.createCanvasSurfaceFacade>) => {
      if (assembly.facadeFailure) throw assembly.facadeFailure;
      return actual.createCanvasSurfaceFacade(...args);
    },
  };
});
vi.mock('../../functions/readCanvasChrome', () => ({
  readCanvasChrome: () => ({
    accent: 0x347b45,
    background: 0xf2f3ee,
    ink: 0x252c27,
    label: 0x626b61,
  }),
}));

afterEach(() => {
  assembly.facadeFailure = null;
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
const unexpected = () => {
  throw new Error('Empty surface must not invoke this capability');
};
/** 测试改写的拖动姿态：kernel 只在 preview-changed 时被重新读取。 */
interface FakeDrag {
  ids: readonly CanvasCardId[];
  position: { x: number; y: number } | null;
  emit?: () => void;
  /** 模拟用户在 kernel 上的操作（双击打开等）。 */
  send?: (intent: CanvasKernelIntent) => void;
}
function mockKernel(previewCleared = vi.fn(), drag: FakeDrag = { ids: [], position: null }) {
  vi.mocked(createPixiCanvasKernel).mockImplementation(async options => {
    drag.emit = () => options.onIntent?.({ kind: 'preview-changed' });
    drag.send = intent => options.onIntent?.(intent);
    const canvas = document.createElement('canvas');
    options.host.append(canvas);
    const kernel: CanvasKernel = {
      canvas,
      setElements() {},
      setCamera() {},
      readCamera: () => ({ x: 0, y: 0, zoom: 1 }),
      animateCamera() {},
      finishTransitions() {},
      readDisplayPosition: id => (drag.ids.includes(id) ? drag.position : null),
      isMoving: () => false,
      readDraggedIds: () => drag.ids,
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
      clearDragPreview() {
        previewCleared();
        options.onIntent?.({ kind: 'preview-changed' });
      },
      setBrush() {},
      setDragHints() {},
      setBitmap: unexpected,
      setRasterTiles: unexpected,
      setRasterScope() {},
      finishRasterFade() {},
      readSettledRaster: () => null,
      closeRasterSource() {},
      invalidateBitmaps() {},
      setAppearance() {},
      resize() {},
      fit() {},
      hitTest: () => null,
      hitTestEdge: () => null,
      press: () => undefined,
      setSelectedEdge() {},
      setHoveredCard() {},
      setHoveredEdge() {},
      setTagNames() {},
      setDocumentTitles() {},
      setThumbnailCards() {},
      setRasterAwaited() {},
      readEdgeGeometry: () => null,
      readCard: () => null,
      visibleCards: () => [],
      renderableCards: () => [],
      rasterCards: () => [],
      readVisibleCardRegions: () => [],
      readMissingBitmapRegions: () => [],
      screenToWorld: point => point,
      worldToScreen: point => point,
      captureImage: unexpected,
      readStats: unexpected,
      destroy: () => canvas.remove(),
    };
    // 内核在创建完成时直接回报，文档和编辑依赖此时还没装配。
    options.onIntent?.({ kind: 'render-status', limited: false, phase: 'ready', message: null });
    return kernel;
  });
}
function createPorts(
  overrides: {
    close?: () => Promise<void>;
    destroyed?: () => void;
    elements?: readonly CanvasElement[];
  } = {}
) {
  const ports: CanvasSurfacePorts = {
    document: {
      read: async documentId => ({
        schemaVersion: 1,
        documentId,
        sequence: 0,
        elements: [...(overrides.elements ?? [])],
      }),
      changes: unexpected,
      commit: unexpected,
      undo: unexpected,
      editing: async () => undefined,
      close: overrides.close ?? (async () => undefined),
      subscribe: () => () => undefined,
    },
    createContent: unexpected,
    createEditor(options) {
      let content: JsonValue = options.content;
      return {
        readContent: () => content,
        readMarkdown: () => '',
        replaceContent: value => {
          content = value;
        },
        insertContent: unexpected,
        captureInsertion: unexpected,
        setEditable() {},
        focus() {},
        destroy: overrides.destroyed ?? (() => undefined),
      };
    },
    markDirty() {},
    subscribeRestored: () => () => undefined,
  };
  return ports;
}
function createHosts() {
  const host = document.createElement('div'),
    editorHost = document.createElement('div'),
    stagingHost = document.createElement('div');
  document.body.append(host, editorHost, stagingHost);
  return { host, editorHost, stagingHost };
}

it('opens and reopens the actual surface when initial readonly cleanup synchronously emits a kernel intent', async () => {
  prepareBrowser();
  const close = vi.fn(async () => undefined),
    destroyed = vi.fn(),
    previewCleared = vi.fn();
  mockKernel(previewCleared);
  const ports = createPorts({ close, destroyed });
  const hosts = createHosts();
  for (let attempt = 0; attempt < 2; attempt++) {
    const surface = await createCanvasSurface({ ...hosts, documentId: 'empty-canvas' }, ports);
    await nextTick();
    expect(surface.session.state.phase.value).toBe('ready');
    expect(surface.error.value).toBeNull();
    expect(surface.session.state.snapshot.value?.documentId).toBe('empty-canvas');
    surface.destroy();
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  expect(previewCleared).toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(2);
  // 纯浏览不提前实例化隐藏 Tiptap 编辑器。
  expect(destroyed).not.toHaveBeenCalled();
});

it('releases the already created kernel when surface assembly throws, and opens normally afterwards', async () => {
  prepareBrowser();
  mockKernel();
  const failure = new Error('binding_unavailable');
  const ports = createPorts();
  const subscribeRestored = vi.spyOn(ports, 'subscribeRestored').mockImplementationOnce(() => {
    throw failure;
  });
  const hosts = createHosts();
  await expect(createCanvasSurface({ ...hosts, documentId: 'canvas' }, ports)).rejects.toBe(
    failure
  );
  expect(hosts.host.querySelector('canvas')).toBeNull();
  const surface = await createCanvasSurface({ ...hosts, documentId: 'canvas' }, ports);
  await nextTick();
  expect(subscribeRestored).toHaveBeenCalledTimes(2);
  expect(hosts.host.querySelector('canvas')).not.toBeNull();
  surface.destroy();
  expect(hosts.host.querySelector('canvas')).toBeNull();
});

it('lazily creates the embedded editor only when entering edit/creation, and destroys it on surface close', async () => {
  prepareBrowser();
  mockKernel();
  const destroyed = vi.fn();
  const ports = createPorts({ destroyed });
  const createEditor = vi.spyOn(ports, 'createEditor');
  const hosts = createHosts();
  const surface = await createCanvasSurface({ ...hosts, documentId: 'canvas' }, ports);
  await nextTick();
  expect(createEditor).not.toHaveBeenCalled();
  await surface.createText({ x: 40, y: 60 });
  await nextTick();
  expect(createEditor).toHaveBeenCalledOnce();
  surface.destroy();
  expect(destroyed).toHaveBeenCalledOnce();
});

it('closes the opened document session and releases every owner when the final assembly step throws', async () => {
  prepareBrowser();
  mockKernel();
  const close = vi.fn(async () => undefined),
    destroyed = vi.fn();
  const failure = new Error('facade_failed');
  assembly.facadeFailure = failure;
  const ports = createPorts({ close, destroyed });
  const hosts = createHosts();
  await expect(createCanvasSurface({ ...hosts, documentId: 'canvas' }, ports)).rejects.toBe(
    failure
  );
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(close).toHaveBeenCalledOnce();
  expect(destroyed).not.toHaveBeenCalled();
  expect(hosts.host.querySelector('canvas')).toBeNull();
});

it('拖动卡片时收起浮条与卡边按钮，挂在卡上的标记按显示位置跟随；松手后回到落地位置', async () => {
  prepareBrowser();
  const drag: FakeDrag = { ids: [], position: null };
  mockKernel(vi.fn(), drag);
  const source = { kind: 'agent', conversationId: 'conversation', runId: 'run' };
  const card = CanvasCardSchema.parse({
    id: 'c1',
    type: 'text',
    schemaVersion: 1,
    revision: 1,
    order: 'a0',
    locked: false,
    color: 'white',
    createdBy: source,
    updatedBy: source,
    createdAt: 0,
    updatedAt: 0,
    x: 40,
    y: 60,
    width: 200,
    height: 140,
    parentId: null,
    data: { contentVersion: 1, heightMode: 'auto', content: { type: 'doc', content: [] } },
  });
  const surface = await createCanvasSurface(
    { ...createHosts(), documentId: 'canvas' },
    createPorts({ elements: [card] })
  );
  await nextTick();
  const shown = () => surface.displayElements.value.find(element => element.id === 'c1');
  expect(surface.draggingCards.value).toBe(false);
  expect(shown()).toMatchObject({ x: 40, y: 60 });

  // kernel 越过拖动阈值后每次移动都发 preview-changed：页面按显示位置投影，浮条与按钮收起。
  drag.ids = [card.id];
  drag.position = { x: 140, y: 90 };
  drag.emit?.();
  expect(surface.draggingCards.value).toBe(true);
  expect(shown()).toMatchObject({ x: 140, y: 90, width: 200, height: 140 });
  // 提交数据不被显示姿态改写。
  expect(surface.session.state.snapshot.value?.elements[0]).toMatchObject({ x: 40, y: 60 });

  drag.ids = [];
  drag.position = null;
  drag.emit?.();
  expect(surface.draggingCards.value).toBe(false);
  expect(shown()).toMatchObject({ x: 40, y: 60 });
  surface.destroy();
});

function existingTextCard() {
  const source = { kind: 'user', conversationId: null, runId: null };
  return CanvasTextCardSchema.parse({
    id: 'c1',
    type: 'text',
    schemaVersion: 1,
    revision: 1,
    order: 'a0',
    locked: false,
    color: 'white',
    createdBy: source,
    updatedBy: source,
    createdAt: 0,
    updatedAt: 0,
    x: 40,
    y: 60,
    width: 200,
    height: 140,
    parentId: null,
    data: { contentVersion: 1, heightMode: 'auto', content: createCanvasPlainTextDocument('原文') },
  });
}

it.each([
  { action: '不修改', input: null, writes: 0, expected: createCanvasPlainTextDocument('原文') },
  {
    action: '删空',
    input: '',
    writes: 1,
    expected: { type: 'doc', content: [{ type: 'paragraph' }] },
  },
  { action: '改写', input: '新正文', writes: 1, expected: createCanvasPlainTextDocument('新正文') },
])(
  '首次打开已有文字卡，$action 后按 Escape，正文和版本只随真实编辑变化',
  async ({ input, writes, expected }) => {
    prepareBrowser();
    const drag: FakeDrag = { ids: [], position: null };
    mockKernel(vi.fn(), drag);
    const hosts = createHosts();
    const card = existingTextCard();
    const ports = createPorts({ elements: [card] });
    // jsdom 没有 Range 布局，ProseMirror 聚焦和输入时会测量光标。
    const createRange = vi.spyOn(document, 'createRange').mockImplementation(() =>
      Object.assign(new Range(), {
        getClientRects: () => hosts.editorHost.getClientRects(),
        getBoundingClientRect: () => hosts.editorHost.getBoundingClientRect(),
      })
    );
    let saved = card;
    const commit = vi.spyOn(ports.document, 'commit').mockImplementation(async request => {
      const operation = request.operations[0];
      if (operation?.op !== 'update') throw new Error('expected text card update');
      saved = CanvasTextCardSchema.parse({
        ...saved,
        ...operation.patch,
        revision: saved.revision + 1,
      });
      return {
        documentId: request.documentId,
        requestId: request.requestId,
        sequence: 1,
        results: [{ index: 0, id: card.id, status: 'applied', reason: null }],
        refs: {},
      };
    });
    ports.document.changes = async documentId => ({
      kind: 'snapshot',
      snapshot: { schemaVersion: 1, documentId, sequence: 1, elements: [saved] },
    });
    // 必须走真正的嵌入表面，空实现无法暴露首次 setEditable 引发的正文回写。
    const surface = await createCanvasSurface(
      { ...hosts, documentId: 'canvas' },
      { ...ports, createEditor: createEmbeddedMarkdownEditor }
    );
    try {
      await drag.send?.({ kind: 'open', id: card.id });
      await vi.waitFor(() => expect(hosts.editorHost.contains(document.activeElement)).toBe(true));
      const paragraph = hosts.editorHost.querySelector('.tiptap p');
      if (!paragraph) throw new Error('missing editor paragraph');
      expect(paragraph.textContent).toBe('原文');
      expect(surface.editor.state.draft.value?.content).toEqual(card.data.content);
      if (input !== null) {
        // jsdom 没有浏览器的默认输入动作，由 ProseMirror 观察实际正文 DOM 变化并派发事务。
        paragraph.textContent = input;
        await vi.waitFor(() => expect(surface.editor.state.draft.value?.content).toEqual(expected));
      }
      surface.keydown(new KeyboardEvent('keydown', { key: 'Escape' }));
      await vi.waitFor(() => expect(surface.editor.state.draft.value).toBeNull());
      expect(commit).toHaveBeenCalledTimes(writes);
      expect(surface.session.state.snapshot.value?.elements[0]).toEqual({
        ...card,
        revision: card.revision + writes,
        data: { ...card.data, content: expected },
      });
    } finally {
      surface.destroy();
      createRange.mockRestore();
    }
  }
);

it('进入正文时精确预览不可用：只在这张卡编辑期间提示，编辑结束就消失', async () => {
  prepareBrowser();
  const drag: FakeDrag = { ids: [], position: null };
  mockKernel(vi.fn(), drag);
  const card = existingTextCard();
  const surface = await createCanvasSurface(
    { ...createHosts(), documentId: 'canvas' },
    createPorts({ elements: [card] })
  );
  await nextTick();
  // 测试 kernel 不给可见区域，精确预览必然不可用，编辑器照常打开。
  await drag.send?.({ kind: 'open', id: card.id });
  await vi.waitFor(() => expect(surface.editor.state.draft.value?.elementId).toBe('c1'));
  const status = () =>
    canvasStatusItems({
      surface,
      error: null,
      saving: false,
      run: async () => {},
      discard: () => {},
      conversion: null,
    }).map(item => item.text);
  expect(status()).toEqual([canvasText('canvas.render.previewUnavailable')]);

  // 正文没改，结束编辑不提交；提示随编辑一起收起，不再常驻状态区。
  await surface.select([]);
  expect(surface.editor.state.draft.value).toBeNull();
  expect(status()).toEqual([]);
  surface.destroy();
});

it('撤销掉选中的副本后再 Shift 追加另一张卡：选区只剩真实存在的卡，浮条按一张卡显示', async () => {
  prepareBrowser();
  mockKernel();
  const original = existingTextCard(),
    other = CanvasTextCardSchema.parse({ ...original, id: 'c2', x: 400 }),
    copy = CanvasTextCardSchema.parse({ ...original, id: 'c3', y: 260 });
  const ports = createPorts({ elements: [original, other, copy] });
  ports.document.undo = async request => ({
    commit: {
      documentId: request.documentId,
      requestId: request.requestId,
      sequence: 1,
      results: [],
      refs: {},
    },
    canUndo: false,
    canRedo: true,
  });
  ports.document.changes = async documentId => ({
    kind: 'snapshot',
    snapshot: { schemaVersion: 1, documentId, sequence: 1, elements: [original, other] },
  });
  const surface = await createCanvasSurface({ ...createHosts(), documentId: 'canvas' }, ports);
  try {
    await surface.select([copy.id]);
    await surface.undo('undo');
    await nextTick();
    expect(surface.selection.ids.value).toEqual([]);

    await surface.select([other.id], true);
    expect(surface.selection.ids.value).toEqual([other.id]);
    expect(surface.selectedCards.value.map(card => card.id)).toEqual([other.id]);
    // 连线要求恰好两张卡：被撤销的副本不能凑成第二张。
    await expect(surface.actions.connect()).rejects.toThrow(
      canvasText('canvas.error.pickTwoCards')
    );
  } finally {
    surface.destroy();
  }
});

it('改分区标题时换选到别的卡（例如拖进一张图片后选中它）：标题先保存、输入框收起；仍选着这个分区时继续编辑', async () => {
  prepareBrowser();
  mockKernel();
  const note = existingTextCard();
  const section = CanvasSectionCardSchema.parse({
    ...note,
    id: 'c2',
    type: 'section',
    x: 0,
    y: 300,
    width: 400,
    height: 240,
    data: { title: '旧标题' },
  });
  const ports = createPorts({ elements: [note, section] });
  const commit = vi.spyOn(ports.document, 'commit').mockImplementation(async request => ({
    documentId: request.documentId,
    requestId: request.requestId,
    sequence: 1,
    results: [{ index: 0, id: section.id, status: 'applied', reason: null }],
    refs: {},
  }));
  ports.document.changes = async documentId => ({
    kind: 'snapshot',
    snapshot: {
      schemaVersion: 1,
      documentId,
      sequence: 1,
      elements: [note, { ...section, revision: 2, data: { title: '新标题' } }],
    },
  });
  const surface = await createCanvasSurface({ ...createHosts(), documentId: 'canvas' }, ports);
  try {
    await surface.select([section.id]);
    surface.sections.begin(section.id);
    surface.sections.state.update('新标题');
    // 再点一下同一个分区：标题照常编辑，不提交。
    await surface.select([section.id]);
    expect(surface.sections.state.draft.value?.value).toBe('新标题');
    expect(commit).not.toHaveBeenCalled();

    await surface.select([note.id]);
    expect(surface.sections.state.draft.value).toBeNull();
    expect(commit).toHaveBeenCalledOnce();
    expect(commit.mock.calls[0]?.[0].operations).toEqual([
      { op: 'update', id: section.id, baseRevision: 1, patch: { data: { title: '新标题' } } },
    ]);
    expect(surface.selection.ids.value).toEqual([note.id]);
  } finally {
    surface.destroy();
  }
});

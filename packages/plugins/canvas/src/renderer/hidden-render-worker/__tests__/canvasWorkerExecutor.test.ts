// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { CanvasCardSchema, type CanvasCard, type CanvasSnapshot } from '../../../shared';
import { CanvasRenderRequestSchema } from '../../../shared/rendering';
import { createCanvasWorkerExecutor } from '../orchestration/createCanvasWorkerExecutor';

const state = vi.hoisted(() => ({ createKernel: vi.fn(), renderBatch: vi.fn() }));
vi.mock('../../kernel', () => ({ createPixiCanvasKernel: state.createKernel }));
vi.mock('../../features/cardRendering', () => ({
  createCanvasCardRasterBatch: () => state.renderBatch,
}));
vi.mock('../../features/cardRendering/content', () => ({
  resolveCanvasDisplayImages: async (assets: unknown) => assets,
}));
vi.mock('../functions/createCardSurface', () => ({ createCardSurface: vi.fn() }));

const source = { kind: 'user', conversationId: null, runId: null };
/** 一批最多 32 张，33 张就要分两批。 */
const cards: CanvasCard[] = Array.from({ length: 33 }, (_, index) =>
  CanvasCardSchema.parse({
    id: `c${index + 1}`,
    type: 'text',
    schemaVersion: 1,
    revision: 1,
    order: `a${index}`,
    locked: false,
    color: 'white',
    createdBy: source,
    updatedBy: source,
    createdAt: 0,
    updatedAt: 0,
    x: index * 300,
    y: 0,
    width: 280,
    height: 180,
    parentId: null,
    data: { contentVersion: 1, content: { type: 'doc', content: [] } },
  })
);
const snapshot: CanvasSnapshot = {
  schemaVersion: 1,
  documentId: 'canvas',
  sequence: 7,
  elements: cards,
};
const request = CanvasRenderRequestSchema.parse({
  protocol: 1,
  requestId: 'r1',
  kind: 'render',
  theme: 'light',
  material: 'paper',
  fontFamily: 'system-ui',
  fontSize: 14,
  dpr: 1,
  width: 800,
  height: 600,
  region: null,
  quality: 1,
  format: 'png',
  snapshot,
});

function fixture() {
  const canvas = document.createElement('canvas'),
    captureImage = vi.fn(async () => 'data:image/png;base64,AA=='),
    destroy = vi.fn(),
    installed: string[] = [];
  state.createKernel.mockResolvedValue({
    canvas,
    captureImage,
    destroy,
    setElements: vi.fn(),
    setDocumentTitles: vi.fn(),
    setTagNames: vi.fn(),
    setThumbnailCards: vi.fn(),
    setAppearance: vi.fn(),
    setCamera: vi.fn(),
    fit: vi.fn(),
    readCamera: () => ({ x: 0, y: 0, zoom: 1 }),
    rasterCards: () => cards,
    readVisibleCardRegions: () => [],
    setRasterTiles: (id: string) => {
      installed.push(id);
      return true;
    },
  });
  return { canvas, captureImage, destroy, installed };
}
afterEach(() => {
  vi.clearAllMocks();
  document.body.replaceChildren();
});

it('分批出图：全部装入后才截图，返回对应的快照序号', async () => {
  const f = fixture();
  state.renderBatch.mockImplementation(async (batch: readonly unknown[]) =>
    batch.map(() => ({ kind: 'ready', tiles: [] }))
  );
  const result = await createCanvasWorkerExecutor()(request, new AbortController().signal);
  expect(result).toMatchObject({ status: 'rendered', requestId: 'r1', sequence: 7 });
  expect(f.installed).toHaveLength(33);
  expect(f.destroy).toHaveBeenCalledOnce();
});

// 重启以后先装好的正文已经没了，而这一批自己是成功的，截图时内核也已恢复正常。
it.each([1, 2])('画第 %i 批时显卡进程重启过：整次明确失败，后面的不再画，不交出缺内容的图', async lostAt => {
  const f = fixture();
  state.renderBatch.mockImplementation(async (batch: readonly unknown[]) => {
    if (state.renderBatch.mock.calls.length === lostAt) {
      f.canvas.dispatchEvent(new Event('webglcontextlost'));
      f.canvas.dispatchEvent(new Event('webglcontextrestored'));
    }
    return batch.map(() => ({ kind: 'ready', tiles: [] }));
  });
  await expect(createCanvasWorkerExecutor()(request, new AbortController().signal)).rejects.toThrow(
    'canvas_graphics_context_lost'
  );
  expect(state.renderBatch).toHaveBeenCalledTimes(lostAt);
  expect(f.captureImage).not.toHaveBeenCalled();
  expect(f.destroy).toHaveBeenCalledOnce();
});

// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { CanvasTextCardSchema, createCanvasPlainTextDocument } from '@plugin/canvas/shared';
import type { CanvasDocumentSession } from '../../canvasDocument';
import { createCanvasCardResize } from '../orchestration/createCanvasCardResize';

const card = CanvasTextCardSchema.parse({
  id: 'c1',
  type: 'text',
  schemaVersion: 1,
  revision: 1,
  order: 'a0',
  locked: false,
  color: 'white',
  createdBy: { kind: 'user', conversationId: null, runId: null },
  updatedBy: { kind: 'user', conversationId: null, runId: null },
  createdAt: 0,
  updatedAt: 0,
  x: 100,
  y: 100,
  width: 200,
  height: 100,
  parentId: null,
  data: { contentVersion: 1, content: createCanvasPlainTextDocument('卡片') },
});
const saved = { documentId: 'doc', requestId: 'resize', results: [], refs: {}, sequence: 2 };

function fixture() {
  const commit = vi.fn<CanvasDocumentSession['commit']>().mockResolvedValue(saved);
  const protect = vi.fn<CanvasDocumentSession['protect']>().mockResolvedValue(undefined);
  const measure = vi.fn<Parameters<typeof createCanvasCardResize>[2]>();
  const report = vi.fn();
  const resize = createCanvasCardResize({ commit, protect }, report, measure);
  const target = document.createElement('div');
  const display = { show: vi.fn(), clear: vi.fn() };
  Object.assign(target, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });
  const send = (type: string, clientX = 0, clientY = 0) =>
    target.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX, clientY }));
  const start = (edge: 'e' | 'se') => {
    target.addEventListener(
      'pointerdown',
      event => resize.start(card, event, { edge, zoom: 1, display }),
      { once: true }
    );
    send('pointerdown');
  };
  return { resize, start, send, commit, protect, measure, report, display };
}

it('松手后到新尺寸提交落地前一直保留预览外框，浮条、锚点与文档详情不先跳回旧外框', async () => {
  const { resize, commit, measure, display, start, send } = fixture();
  const pending = Promise.withResolvers<typeof saved>();
  commit.mockReturnValue(pending.promise);
  start('se');
  send('pointermove', -60, -40);
  expect(resize.state.preview.value).toMatchObject({ width: 140, height: 60 });
  send('pointerup', -60, -40);
  expect(measure).not.toHaveBeenCalled();
  expect(commit).toHaveBeenCalledWith([
    expect.objectContaining({
      patch: { width: 140, height: 60, data: { ...card.data, heightMode: 'fixed' } },
    }),
  ]);
  expect(resize.state.preview.value).toMatchObject({ width: 140, height: 60 });
  expect(display.clear).not.toHaveBeenCalled();

  pending.resolve(saved);
  await vi.waitFor(() => expect(display.clear).toHaveBeenCalledOnce());
  expect(resize.state.preview.value).toBeNull();
});

it('仅拖动左右边时，松手后等正文排版完成再一起提交宽高，保留自动高度', async () => {
  const { resize, commit, measure, start, send } = fixture();
  const pending = Promise.withResolvers<number>();
  measure.mockReturnValue(pending.promise);
  start('e');
  send('pointermove', 120);
  expect(measure).not.toHaveBeenCalled();
  send('pointerup', 120);
  expect(measure).toHaveBeenCalledWith(card, 320, expect.any(AbortSignal));
  expect(resize.state.preview.value).toMatchObject({ width: 320 });
  expect(commit).not.toHaveBeenCalled();
  pending.resolve(176);
  await vi.waitFor(() =>
    expect(commit).toHaveBeenCalledWith([
      expect.objectContaining({ op: 'update', id: 'c1', patch: { width: 320, height: 176 } }),
    ])
  );
});

it('受管资源缺失时拒绝改宽，撤销预览并释放字段保护', async () => {
  const { resize, commit, protect, measure, report, start, send } = fixture();
  const error = new Error('resource_unavailable');
  measure.mockRejectedValue(error);
  start('e');
  send('pointerup', 120);
  await vi.waitFor(() => expect(report).toHaveBeenCalledWith(error));
  expect(commit).not.toHaveBeenCalled();
  expect(resize.state.preview.value).toBeNull();
  expect(protect).toHaveBeenLastCalledWith(card.id, [], 'resize');
});

it('再次拖动会取消上次测量，旧结果不能写回或清除新预览', async () => {
  const { resize, commit, measure, report, start, send } = fixture();
  const pending = Promise.withResolvers<number>();
  measure.mockReturnValue(pending.promise);
  start('e');
  send('pointerup', 120);
  start('e');
  send('pointermove', 150);
  expect(measure.mock.calls[0][2].aborted).toBe(true);
  pending.resolve(176);
  await pending.promise;
  expect(commit).not.toHaveBeenCalled();
  expect(report).not.toHaveBeenCalled();
  expect(resize.state.preview.value).toMatchObject({ width: 350 });
  resize.dispose();
});

it('下一次拖动不掩盖已发出的提交被拒绝的错误', async () => {
  const { resize, commit, start, send, report } = fixture();
  const pending = Promise.withResolvers<typeof saved>();
  commit.mockReturnValue(pending.promise);
  start('se');
  send('pointerup', 20, 10);
  start('e');
  send('pointermove', 150);
  const rejected = new Error('revision_conflict');
  pending.reject(rejected);
  await vi.waitFor(() => expect(report).toHaveBeenCalledWith(rejected));
  expect(resize.state.preview.value).toMatchObject({ width: 350 });
  resize.dispose();
});

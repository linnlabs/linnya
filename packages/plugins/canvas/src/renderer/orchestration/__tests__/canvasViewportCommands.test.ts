// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { CanvasCardSchema, CanvasElementSchema, type CanvasCamera } from '@plugin/canvas/shared';
import { createCanvasViewportCommands } from '../createCanvasViewportCommands';
import { createCanvasDraftDiscard } from '../createCanvasDraftDiscard';
import { describeCanvasSelection } from '../../features/accessibility';
import { NO_CANVAS_VIEWPORT_INSETS } from '../../kernel/navigation';
const identity = {
  schemaVersion: 1,
  revision: 1,
  order: 'a0',
  locked: false,
  color: 'white',
  createdBy: { kind: 'user', conversationId: null, runId: null },
  updatedBy: { kind: 'user', conversationId: null, runId: null },
  createdAt: 0,
  updatedAt: 0,
};
it('搜索线标签可定位真实线几何并选择线，删除后的旧结果不会把视野重置', async () => {
  const edge = CanvasElementSchema.parse({
    ...identity,
    id: 'e1',
    type: 'edge',
    from: { kind: 'point', x: 10, y: 20 },
    to: { kind: 'point', x: 300, y: 80 },
    direction: 'forward',
    lineStyle: 'straight',
    label: '证据',
  });
  let camera: CanvasCamera = { x: 0, y: 0, zoom: 1 },
    elements = [edge];
  const animateCamera = vi.fn(),
    finishTransitions = vi.fn(),
    selectEdge = vi.fn(async () => true),
    select = vi.fn(async () => true);
  const canvas = document.createElement('canvas');
  Object.defineProperties(canvas, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
  const viewport = createCanvasViewportCommands({
    kernel: {
      canvas,
      animateCamera,
      finishTransitions,
      readCamera: () => camera,
      setCamera: value => {
        camera = value;
      },
      readEdgeGeometry: () => ({
        from: { x: 10, y: 20 },
        to: { x: 300, y: 80 },
        midpoint: { x: 155, y: 50 },
        points: [
          { x: 10, y: 20 },
          { x: 300, y: 80 },
        ],
        fromSide: null,
        toSide: null,
      }),
    },
    setCamera: () => {},
    refresh: () => {},
    cards: () => [],
    selected: () => [],
    elements: () => elements,
    select,
    selectEdge,
    readInsets: () => NO_CANVAS_VIEWPORT_INSETS,
  });
  await viewport.focusElements([edge.id]);
  expect(selectEdge).toHaveBeenCalledWith('e1');
  expect(select).not.toHaveBeenCalled();
  expect(animateCamera).toHaveBeenCalledWith({ zoom: 1, x: 244.5, y: 249.5 }, 320);
  elements = [];
  viewport.locate([edge.id]);
  expect(animateCamera).toHaveBeenCalledOnce();
  select.mockResolvedValueOnce(false);
  await viewport.focusRectangle({ x: 200, y: 300, width: 100, height: 80 });
  expect(animateCamera).toHaveBeenCalledOnce();
  await viewport.focusRectangle({ x: 200, y: 300, width: 100, height: 80 });
  expect(select).toHaveBeenLastCalledWith([]);
  expect(animateCamera).toHaveBeenLastCalledWith({ zoom: 1, x: 150, y: -40 }, 320);
});
it('读屏摘要使用可访问文档标题与有界内容；保存中不能放弃草稿，确认后只清本地参与者', () => {
  const targetId = 'private-target-uuid';
  const card = CanvasElementSchema.parse({
    ...identity,
    id: 'c1',
    type: 'document',
    x: 0,
    y: 0,
    width: 300,
    height: 200,
    parentId: null,
    data: { documentId: targetId },
  });
  const description = describeCanvasSelection([card], [card.id], new Map([[targetId, '项目资料']]));
  expect(description).toContain('文档卡：项目资料');
  expect(description).not.toContain(targetId);
  let saving = true,
    generation: string | null = 'unsaved';
  const discarded = vi.fn(() => {
      generation = null;
    }),
    changed = vi.fn(),
    focus = vi.fn();
  const discard = createCanvasDraftDiscard({
    participants: [{ readGeneration: () => generation, discard: discarded }],
    saving: () => saving,
    changed,
    focus,
  });
  expect(discard).toThrow('等待保存');
  expect(discarded).not.toHaveBeenCalled();
  saving = false;
  discard();
  expect(discarded).toHaveBeenCalledOnce();
  expect(changed).toHaveBeenCalledOnce();
  expect(focus).toHaveBeenCalledOnce();
});
it('定位或适应选区前记录原视角，返回原视角后可平滑恢复并清空栈', () => {
  const card = CanvasCardSchema.parse({
    ...identity,
    id: 'c1',
    type: 'text',
    x: 900,
    y: 600,
    width: 280,
    height: 100,
    parentId: null,
    data: {
      contentVersion: 1,
      content: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '远方卡片' }] }],
      },
      heightMode: 'auto',
    },
  });
  let camera: CanvasCamera = { x: 12, y: 34, zoom: 1 };
  const animateCamera = vi.fn((next: CanvasCamera) => {
    camera = next;
  });
  const canvas = document.createElement('canvas');
  Object.defineProperties(canvas, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
  const viewport = createCanvasViewportCommands({
    kernel: {
      canvas,
      animateCamera,
      finishTransitions: vi.fn(),
      readCamera: () => camera,
      setCamera: value => {
        camera = value;
      },
      readEdgeGeometry: () => null,
    },
    setCamera: () => {},
    refresh: () => {},
    cards: () => [card],
    selected: () => [card],
    elements: () => [card],
    select: vi.fn(async () => true),
    selectEdge: vi.fn(async () => true),
    readInsets: () => NO_CANVAS_VIEWPORT_INSETS,
  });
  expect(viewport.canGoBack.value).toBe(false);
  viewport.locate([card.id]);
  expect(viewport.canGoBack.value).toBe(true);
  expect(camera.x).not.toBe(12);
  viewport.goBack();
  expect(animateCamera).toHaveBeenLastCalledWith({ x: 12, y: 34, zoom: 1 }, 260);
  expect(viewport.canGoBack.value).toBe(false);
  viewport.fit(true);
  expect(viewport.canGoBack.value).toBe(true);
  viewport.goBack();
  expect(camera).toEqual({ x: 12, y: 34, zoom: 1 });
  expect(viewport.canGoBack.value).toBe(false);
});
it('适应视图与键盘显露把卡片放在顶部命令条和底栏之间，不落到它们下面', () => {
  // 一列竖排的树：适应视图前后都要整列可见；底栏因审阅条和树状键盘提示加高到 110px。
  const column = [0, 1, 2, 3, 4].map(index =>
    CanvasElementSchema.parse({
      ...identity,
      id: `c${index + 1}`,
      type: 'text',
      x: 0,
      y: index * 160,
      width: 240,
      height: 120,
      parentId: null,
      data: {
        contentVersion: 1,
        content: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: `第 ${index} 层` }] }],
        },
        heightMode: 'auto',
      },
    })
  );
  const cards = column.flatMap(element => (element.type === 'text' ? [element] : []));
  const insets = { top: 60, right: 0, bottom: 110, left: 0 };
  let camera: CanvasCamera = { x: 0, y: 0, zoom: 1 };
  const canvas = document.createElement('canvas');
  Object.defineProperties(canvas, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
  const viewport = createCanvasViewportCommands({
    kernel: {
      canvas,
      animateCamera: vi.fn(),
      finishTransitions: vi.fn(),
      readCamera: () => camera,
      setCamera: value => {
        camera = value;
      },
      readEdgeGeometry: () => null,
    },
    setCamera: () => {},
    refresh: () => {},
    cards: () => cards,
    selected: () => [],
    elements: () => column,
    select: vi.fn(async () => true),
    selectEdge: vi.fn(async () => true),
    readInsets: () => insets,
  });
  const screenTop = (card: { y: number }) => card.y * camera.zoom + camera.y,
    screenBottom = (card: { y: number; height: number }) =>
      (card.y + card.height) * camera.zoom + camera.y;
  viewport.fit();
  expect(Math.min(...cards.map(screenTop))).toBeGreaterThanOrEqual(insets.top);
  expect(Math.max(...cards.map(screenBottom))).toBeLessThanOrEqual(600 - insets.bottom);

  // 放大后用键盘走到最下面一张：只平移到它露出底栏之上，不停在底栏下面。
  camera = { x: 0, y: 0, zoom: 1 };
  viewport.reveal(cards[4].id);
  expect(screenBottom(cards[4])).toBeLessThanOrEqual(600 - insets.bottom);
  viewport.reveal(cards[0].id);
  expect(screenTop(cards[0])).toBeGreaterThanOrEqual(insets.top);
});

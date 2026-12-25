import { afterEach, expect, it, vi } from 'vitest';
import { CanvasCardSchema, type CanvasCard } from '../../../../../shared';
import { CanvasMapLabels } from '../CanvasMapLabels';

vi.mock('pixi.js', () => ({
  CanvasSource: class {},
  Texture: class {
    source = { update: vi.fn(), resource: { width: 1, height: 1 } };
    destroy = vi.fn();
  },
  Sprite: class {
    visible = true;
    width = 0;
    height = 0;
    readonly position = { set: vi.fn() };
    readonly destroy = vi.fn();
  },
}));

const source = { kind: 'user', conversationId: null, runId: null };
function card(index: number, x: number, y: number, title = `主题${index}`) {
  return CanvasCardSchema.parse({
    id: `c${index}`,
    schemaVersion: 1,
    revision: 1,
    order: `a${index}`,
    locked: false,
    color: 'white',
    createdBy: source,
    updatedBy: source,
    createdAt: 0,
    updatedAt: 0,
    x,
    y,
    width: 240,
    height: 120,
    parentId: null,
    type: 'text',
    data: {
      contentVersion: 1,
      content: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: title }] }],
      },
    },
  });
}
function setup(width: (text: string) => number = () => 80) {
  // 控制度量只验证实际owner的数据流/避让，不把此CPU fixture当成系统字体或GPU像素证明。
  const measureText = vi.fn((text: string) => ({ width: text.length ? width(text) : 0 }));
  const context = {
    font: '',
    textBaseline: '',
    globalAlpha: 1,
    fillStyle: '',
    measureText,
    clearRect: vi.fn(),
    setTransform: vi.fn(),
    fillText: vi.fn(),
  };
  const canvas = { width: 0, height: 0, getContext: () => context };
  vi.stubGlobal('document', { createElement: () => canvas });
  return { labels: new CanvasMapLabels(), measureText, fillText: context.fillText };
}
afterEach(() => {
  vi.unstubAllGlobals();
});

it('60张卡排成四组后，150px同格里的分离短标题不会整列消失，pan仍复用同一排版', () => {
  const state = setup(),
    cards = Array.from({ length: 60 }, (_, index) =>
      card(index + 1, (index % 4) * 320, Math.floor(index / 4) * 160)
    );
  const input = {
    cards,
    obstacles: cards,
    width: 1400,
    height: 900,
    dark: false,
    visible: true,
    camera: { x: 40, y: 131.18644067796612, zoom: 0.2796610169491525 },
  };
  state.labels.draw(input);
  expect(cards.every(card => state.labels.hasLabel(card.id))).toBe(true);
  expect(state.fillText).toHaveBeenCalledTimes(60);
  const measurements = state.measureText.mock.calls.length;
  state.labels.draw({ ...input, camera: { ...input.camera, x: input.camera.x + 10 } });
  expect(state.fillText).toHaveBeenCalledTimes(60);
  expect(state.measureText).toHaveBeenCalledTimes(measurements);
  state.labels.destroy();
});

it('真实相交按输入优先序保留首标签，12k重叠候选在测宽前排除且重画不重复测宽', () => {
  const state = setup(),
    cards = Array.from({ length: 12000 }, (_, index) => card(index + 1, 0, 0, `独立标题${index}`));
  const input = {
    cards,
    obstacles: cards,
    width: 1400,
    height: 900,
    dark: false,
    visible: true,
    camera: { x: 0, y: 0, zoom: 0.1 },
  };
  state.labels.draw(input);
  expect(state.labels.hasLabel(cards[0].id)).toBe(true);
  expect(state.labels.hasLabel(cards[1].id)).toBe(false);
  expect(state.fillText).toHaveBeenCalledTimes(1);
  expect(state.measureText).toHaveBeenCalledTimes(1);
  state.labels.invalidate();
  state.labels.draw(input);
  expect(state.fillText).toHaveBeenCalledTimes(2);
  expect(state.measureText).toHaveBeenCalledTimes(1);
  const preferred = cards[5000];
  state.labels.draw({ ...input, cards: [preferred, ...cards.filter(card => card !== preferred)] });
  expect(state.labels.hasLabel(preferred.id)).toBe(true);
  expect(state.labels.hasLabel(cards[0].id)).toBe(false);
  expect(state.fillText).toHaveBeenCalledTimes(3);
  expect(state.measureText).toHaveBeenCalledTimes(2);
  state.labels.destroy();
});

it('隐藏长文档改短需要重新避让；anchor快拒的候选不额外登记标题宽度依赖', () => {
  // 每字 13px：碰到右邻卡的标题会被截短而不会整条消失，真实会整条让位的是外框标题越过框内成员已占的标题。
  const state = setup(text => Array.from(text).length * 13);
  // 屏幕上（含 160px 预留）：文档外框 (160,160,240,120) 框住两张成员卡，成员不截短外框的标题。
  // 优先卡 (200,160) 标题占 [202,228]；被遮卡与它左缘对齐、低 10px，锚点落在优先标题里被快拒。
  const priority = card(1, 160, 0, '优先');
  const document = CanvasCardSchema.parse({
    ...card(2, 0, 0),
    width: 960,
    height: 480,
    type: 'document',
    data: { documentId: 'source-document' },
  });
  const covered = card(3, 160, 40, '被左边缘遮住');
  let documentTitle = '长文档标题';
  const input = {
    cards: [priority, document, covered],
    obstacles: [priority, document, covered],
    width: 1400,
    height: 900,
    dark: false,
    visible: true,
    camera: { x: 0, y: 0, zoom: 0.25 },
    readTitle: (card: CanvasCard) =>
      card.type === 'document' ? documentTitle : card.id === priority.id ? '优先' : '被左边缘遮住',
  };
  state.labels.draw(input);
  expect(state.labels.hasLabel(document.id)).toBe(false);
  expect(state.labels.dependsOnTitle(document.id)).toBe(true);
  expect(state.labels.dependsOnTitle(covered.id)).toBe(false);
  documentTitle = '短';
  state.labels.invalidate();
  state.labels.draw(input);
  expect(state.labels.hasLabel(document.id)).toBe(true);
  expect(state.labels.hasLabel(priority.id)).toBe(true);
  state.labels.draw({ ...input, cards: [] });
  expect(state.labels.dependsOnTitle(document.id)).toBe(false);
  state.labels.destroy();
});

it('概览标题伸进右侧空白时完整显示，碰到右邻卡截在它左边缘之前；框住的成员卡不截短外框的标题', () => {
  const state = setup(text => Array.from(text).length * 13);
  const title = '东南亚充电网络调研要点';
  // 一行四张卡，屏幕上卡宽 60px、间距 18px：前三张的标题碰到右邻，最后一张右侧是空白。
  const row = Array.from({ length: 4 }, (_, index) => card(index + 1, index * 312, 0, title));
  const frame = { ...card(9, 0, 400, '证据与访谈'), width: 1200, height: 600 };
  const member = card(10, 24, 448, '成员卡');
  const cards = [...row, frame, member];
  state.labels.draw({
    cards,
    obstacles: cards,
    width: 1400,
    height: 900,
    dark: false,
    visible: true,
    camera: { x: 0, y: 0, zoom: 0.25 },
  });
  const drawn = new Map(state.fillText.mock.calls.map(([text, x, y]) => [`${x},${y}`, text]));
  // 卡左边 160+78i，锚点再右移 2px；可用宽 = 右邻左边缘 - 4px 空隙 - 锚点 = 72px，每字 13px 放得下 5 个字。
  for (const index of [0, 1, 2]) expect(drawn.get(`${162 + index * 78},162`)).toBe('东南亚充电');
  // 右侧空白：按 140px 上限截，不受卡宽限制。
  expect(drawn.get(`${162 + 3 * 78},162`)).toBe('东南亚充电网络调研要');
  expect(drawn.get('162,262')).toBe('证据与访谈');
  expect(row.every(item => state.labels.hasLabel(item.id))).toBe(true);
  state.labels.destroy();
});

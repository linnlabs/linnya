// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { CanvasCardSchema, type CanvasCard, type CanvasCardId } from '@plugin/canvas/shared';
import type { CardRasterizer } from '../../capabilities/textRasterization';
import type { CanvasRasterKernel } from '../../definitions/canvasRasterPresentation';
import type { CanvasRasterMemory } from '../../features/rasterMemory';
import {
  createCanvasRasterPresentation,
  resolveCanvasRasterTierScale,
} from '../createCanvasRasterPresentation';

// 真实光栅器要浏览器的离屏绘制；这里只验证编排：谁先出、装入什么、何时替换。
vi.mock('../../capabilities/textRasterization', async importOriginal => {
  const actual = await importOriginal<typeof import('../../capabilities/textRasterization')>();
  const rasterizer: CardRasterizer = {
    measure: async () => 90,
    measureBatch: async requests => requests.map(() => ({ status: 'fulfilled', value: 90 })),
    rasterize: async () => {
      throw new Error('single paint not expected');
    },
    rasterizeBatch: async requests =>
      requests.map(request => ({
        bitmap: { width: request.width, height: request.height, close() {} },
        width: request.width,
        height: request.height,
        contentHeight: 90,
      })),
    dispose() {},
  };
  return { ...actual, createHtmlCardRasterizer: () => rasterizer };
});
// 卡面样式摘要由构建期样式内容决定；用例改它来模拟“应用升级后卡面样式变了”。
const cardFaceStyle = vi.hoisted(() => ({ version: 'style-a' }));
vi.mock('../../features/cardRendering', async importOriginal => {
  const actual = await importOriginal<typeof import('../../features/cardRendering')>();
  return {
    ...actual,
    get CANVAS_CARD_FACE_STYLE_VERSION() {
      return cardFaceStyle.version;
    },
  };
});

const source = { kind: 'user', conversationId: null, runId: null };
const common = {
  schemaVersion: 1,
  revision: 1,
  order: 'a0',
  locked: false,
  color: 'white',
  createdBy: source,
  updatedBy: source,
  createdAt: 0,
  updatedAt: 0,
  x: 0,
  y: 0,
  width: 280,
  height: 180,
  parentId: null,
};
const note = CanvasCardSchema.parse({
  ...common,
  id: 'c1',
  type: 'text',
  data: { contentVersion: 1, content: { type: 'doc', content: [] } },
});
const report = CanvasCardSchema.parse({
  ...common,
  id: 'c2',
  type: 'document',
  data: { documentId: 'doc-a' },
});

function createKernel(cards: readonly CanvasCard[]) {
  const bitmaps = new Map<CanvasCardId, string>(),
    scopes = new Map<CanvasCardId, string>();
  const installs: { id: CanvasCardId; key: string }[] = [],
    swapped: CanvasCardId[] = [],
    closed: CanvasCardId[] = [],
    awaited: CanvasCardId[][] = [];
  let lost = false;
  const kernel: CanvasRasterKernel = {
    canvas: document.createElement('canvas'),
    readCamera: () => ({ x: 0, y: 0, zoom: 1 }),
    readResolution: () => 1,
    isMoving: () => false,
    readRenderStatus: () => ({
      limited: lost,
      phase: lost ? 'restoring' : 'ready',
      message: null,
    }),
    rasterCards: () => cards,
    readCard: id => cards.find(card => card.id === id) ?? null,
    readVisibleCardRegions: id =>
      cards.flatMap(card =>
        card.id === id ? [{ x: 0, y: 0, width: card.width, height: card.height }] : []
      ),
    readMissingBitmapRegions: (id, key, regions) => (bitmaps.get(id) === key ? [] : regions),
    readRasterReceipt: () => null,
    readSettledRaster: () => null,
    closeRasterSource: id => closed.push(id),
    setRasterTiles(id, _revision, key) {
      if (lost) return false;
      bitmaps.set(id, key);
      installs.push({ id, key });
      return true;
    },
    setRasterScope(id, scope) {
      if (scopes.get(id) === scope) return;
      scopes.set(id, scope);
      bitmaps.delete(id);
    },
    setRasterAwaited: ids => awaited.push([...ids]),
    finishRasterFade: id => swapped.push(id),
    screenToWorld: point => point,
  };
  // 与真实内核一致：丢失当场清掉位图并拒收新图，恢复后才在画布上发事件。
  const graphics = {
    lose() {
      lost = true;
      bitmaps.clear();
      kernel.canvas.dispatchEvent(new Event('webglcontextlost'));
    },
    restore() {
      lost = false;
      kernel.canvas.dispatchEvent(new Event('webglcontextrestored'));
    },
  };
  return { kernel, installs, swapped, closed, awaited, graphics };
}

type Stamp = Parameters<CanvasRasterMemory['settled']>[1];
/** 只记录编排对记忆的调用；`remembered` 是这次打开时磁盘上有的卡面。 */
function createMemory(remembered: { portable: string; scale: number } | null) {
  const settled = new Map<CanvasCardId, Stamp>(),
    forgotten: CanvasCardId[] = [],
    dismissed: CanvasCardId[] = [];
  let available = remembered !== null;
  const memory: CanvasRasterMemory = {
    ready: Promise.resolve(),
    connect() {},
    remembers: id => id === report.id && available,
    recall(id, _base, authorized) {
      if (id !== report.id || !available || !remembered) return null;
      if (!authorized) return 'pending';
      available = false;
      return { bitmap: { width: 280, height: 180, close() {} }, ...remembered };
    },
    forget(id) {
      available = false;
      forgotten.push(id);
    },
    dismiss(id) {
      available = false;
      dismissed.push(id);
    },
    settled: (id, stamp) => settled.set(id, stamp),
    disconnect() {},
  };
  return { memory, settled, forgotten, dismissed };
}

function open(options: {
  readonly cards?: readonly CanvasCard[];
  readonly memory?: CanvasRasterMemory;
  readonly scope?: string;
  readonly revision?: string;
  readonly createContent?: (card: CanvasCard) => Promise<HTMLElement>;
}) {
  const host = document.createElement('div');
  document.body.append(host);
  const state = {
    loading: new Set<CanvasCardId>(),
    visible: true as boolean | null,
    revision: options.revision ?? 'ready:v1',
  };
  const prepared: CanvasCardId[] = [],
    failures: string[] = [];
  const view = createKernel(options.cards ?? [note, report]);
  const raster = createCanvasRasterPresentation({
    host,
    kernel: view.kernel,
    readAppearance: () => ({ dark: false, material: 'paper', overview: 'titles' }),
    reportFailure: message => failures.push(message),
    createContent: async card => {
      prepared.push(card.id);
      return options.createContent?.(card) ?? document.createElement('div');
    },
    readContentIdentity: card =>
      card.type === 'document'
        ? { scope: options.scope ?? 'doc-a:1', revision: state.revision }
        : { scope: '', revision: '' },
    readContentLoading: card => state.loading.has(card.id),
    readReferencesVisible: card => (card.type === 'document' ? state.visible : true),
    readReferences: card => (card.type === 'document' ? ['doc-a'] : []),
    memory: options.memory,
    suspendWhenHidden: false,
  });
  return { ...view, raster, state, prepared, failures };
}
const installed = (view: ReturnType<typeof open>) => view.installs.map(item => item.id);
const opened: ReturnType<typeof open>[] = [];
const track = (view: ReturnType<typeof open>) => {
  opened.push(view);
  return view;
};
/** 先正常出一次图，拿到这张卡被记下时的身份；之后的用例把它当作磁盘上的记录。 */
async function rememberFirstVisit() {
  const first = createMemory(null),
    view = track(open({ memory: first.memory }));
  view.raster.refresh();
  await vi.waitFor(() => expect(first.settled.has(report.id)).toBe(true));
  const stamp = first.settled.get(report.id);
  if (!stamp) throw new Error('missing stamp');
  return stamp;
}

afterEach(() => {
  cardFaceStyle.version = 'style-a';
  for (const view of opened.splice(0)) view.raster.dispose();
  document.body.replaceChildren();
});

it('预览还没回来的文档卡不拖住别的卡，回来后单独出图', async () => {
  const view = track(open({}));
  view.state.loading.add(report.id);
  view.raster.refresh();
  await vi.waitFor(() => expect(installed(view)).toEqual([note.id]));
  // 文档卡连DOM都没有开始准备：没有进入出图批次，也就不会让同批的卡等它。
  expect(view.prepared).toEqual([note.id]);

  view.state.loading.clear();
  view.raster.refresh();
  await vi.waitFor(() => expect(installed(view)).toEqual([note.id, report.id]));
  // 没有卡面记忆的画布（历史预览）不会再读回，装入后原图马上放掉。
  expect(view.closed).toEqual([note.id, report.id]);
});

it('图形上下文丢失期间不出图；恢复后可见的卡全部重新出图，丢失前失败过的也再试', async () => {
  let broken = true;
  const view = track(
    open({
      createContent: async card => {
        if (card.id === report.id && broken) throw new Error('graphics_lost');
        return document.createElement('div');
      },
    })
  );
  view.raster.refresh();
  await vi.waitFor(() => expect(view.failures).toHaveLength(1));
  expect(installed(view)).toEqual([note.id]);

  view.graphics.lose();
  view.raster.refresh();
  await new Promise(resolve => setTimeout(resolve, 20));
  // 出了也没处放；一直不恢复时更不能反复出图空转。
  expect(view.prepared).toEqual([note.id, report.id]);

  broken = false;
  view.graphics.restore();
  await vi.waitFor(() => expect(installed(view)).toEqual([note.id, note.id, report.id]));
  expect(view.failures).toHaveLength(1);
});

it('丢失时正在等精确图的那张卡：打开动作按拿不到继续，恢复后不用别的触发也会重新出图', async () => {
  const held: (() => void)[] = [];
  const view = track(
    open({
      cards: [note],
      createContent: async () => {
        if (!held.length) await new Promise<void>(resolve => held.push(resolve));
        return document.createElement('div');
      },
    })
  );
  const exact = view.raster.prepareEditing(note.id);
  await vi.waitFor(() => expect(held).toHaveLength(1));
  view.graphics.lose();
  view.graphics.restore();
  held[0]();
  await expect(exact).resolves.toBe('unavailable');
  await vi.waitFor(() => expect(installed(view)).toEqual([note.id]));
});

it('丢失前开始的出图后来失败了：不当成内容出错报给用户', async () => {
  let fail = () => {};
  const view = track(
    open({
      cards: [note],
      createContent: async () => {
        if (view.prepared.length === 1)
          await new Promise<void>((_resolve, reject) => {
            fail = () => reject(new Error('html_canvas_paint_timeout'));
          });
        return document.createElement('div');
      },
    })
  );
  view.raster.refresh();
  await vi.waitFor(() => expect(view.prepared).toHaveLength(1));
  view.graphics.lose();
  fail();
  await new Promise(resolve => setTimeout(resolve, 20));
  view.graphics.restore();
  await vi.waitFor(() => expect(installed(view)).toEqual([note.id]));
  expect(view.failures).toEqual([]);
});

it('丢失前就开始、恢复后才画完的图可能是空白，不装入，等重新出的那张', async () => {
  const held: (() => void)[] = [];
  const view = track(
    open({
      createContent: async () => {
        if (!held.length) await new Promise<void>(resolve => held.push(resolve));
        return document.createElement('div');
      },
    })
  );
  view.raster.refresh();
  await vi.waitFor(() => expect(held).toHaveLength(1));
  view.graphics.lose();
  view.graphics.restore();
  held[0]();
  await vi.waitFor(() => expect(installed(view)).toEqual([note.id, report.id]));
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(installed(view)).toEqual([note.id, report.id]);
  expect(view.prepared).toEqual([note.id, note.id, report.id]);
});

it('重新打开：确认引用可见前只露纸面，确认后先画记住的卡面，内容没变时直接替换', async () => {
  const stamp = await rememberFirstVisit();
  expect(stamp.references).toEqual(['doc-a']);

  // 换一次打开：授权世代不同（doc-a:7），内容版本相同。
  const again = createMemory({ portable: stamp.portable, scale: stamp.scale }),
    view = track(open({ memory: again.memory, scope: 'doc-a:7' }));
  view.state.visible = null;
  view.state.loading.add(report.id);
  view.raster.refresh();
  // 还没确认文档可见：不画旧画面，也不显示身份牌。
  expect(view.awaited.at(-1)).toEqual([report.id]);
  expect(view.installs.some(item => item.id === report.id)).toBe(false);

  view.state.visible = true;
  view.raster.refresh();
  expect(view.installs.find(item => item.id === report.id)?.key).toBe('remembered');
  expect(view.awaited.at(-1)).toEqual([]);

  // 预览读回来，正式图照常重新出；内容与采样都没变，直接替换不淡入。
  view.state.loading.clear();
  view.raster.refresh();
  await vi.waitFor(() =>
    expect(view.installs.filter(item => item.id === report.id)).toHaveLength(2)
  );
  expect(view.swapped).toEqual([report.id]);
  expect(again.settled.get(report.id)?.portable).toBe(stamp.portable);
});

it('重新打开后内容变了：旧画面照常先画，换成新内容时保留淡入', async () => {
  const stamp = await rememberFirstVisit();
  const again = createMemory({ portable: stamp.portable, scale: stamp.scale }),
    view = track(open({ memory: again.memory, revision: 'ready:v2' }));
  view.raster.refresh();
  expect(view.installs.find(item => item.id === report.id)?.key).toBe('remembered');
  await vi.waitFor(() =>
    expect(view.installs.filter(item => item.id === report.id)).toHaveLength(2)
  );
  expect(view.swapped).toEqual([]);
  expect(again.settled.get(report.id)?.portable).not.toBe(stamp.portable);
});

it('引用的文档已删除、移出项目或插件停用：不画记住的卡面，并删掉记录', async () => {
  const stamp = await rememberFirstVisit();
  const again = createMemory({ portable: stamp.portable, scale: stamp.scale }),
    view = track(open({ memory: again.memory }));
  view.state.visible = false;
  view.raster.refresh();
  expect(again.forgotten).toEqual([report.id]);
  await vi.waitFor(() => expect(installed(view)).toContain(report.id));
  expect(view.installs.some(item => item.key === 'remembered')).toBe(false);
});

it('等旧画面的卡出图失败时放回身份牌', async () => {
  const stamp = await rememberFirstVisit();
  const again = createMemory({ portable: stamp.portable, scale: stamp.scale }),
    view = track(
      open({
        memory: again.memory,
        createContent: async card => {
          if (card.id === report.id) throw new Error('preview_unavailable');
          return document.createElement('div');
        },
      })
    );
  // 引用一直没查完：旧画面给不出来，卡片只露纸面。
  view.state.visible = null;
  view.raster.refresh();
  expect(view.awaited.at(-1)).toEqual([report.id]);
  await vi.waitFor(() => expect(view.failures).toHaveLength(1));
  expect(again.dismissed).toEqual([report.id]);
  await vi.waitFor(() => expect(view.awaited.at(-1)).toEqual([]));
});

it('统一几何采样阶梯：40→41 卡不触发全屏换档重栅，缩小直接复用高档位图，编辑仍保持精确采样', async () => {
  expect(resolveCanvasRasterTierScale(0.2)).toBe(0.5);
  expect(resolveCanvasRasterTierScale(0.5)).toBe(0.5);
  expect(resolveCanvasRasterTierScale(0.75)).toBe(1);
  expect(resolveCanvasRasterTierScale(1.0)).toBe(1);
  expect(resolveCanvasRasterTierScale(1.6)).toBe(2);
  expect(resolveCanvasRasterTierScale(2.0001)).toBe(2);
  expect(resolveCanvasRasterTierScale(2.5)).toBe(3);
  expect(resolveCanvasRasterTierScale(10)).toBe(8);

  const cards = Array.from({ length: 42 }, (_, index) =>
    CanvasCardSchema.parse({
      ...common,
      id: `c${index + 1}`,
      type: 'text',
      data: { contentVersion: 1, content: { type: 'doc', content: [] } },
    })
  );
  let visibleCount = 40;
  let zoom = 0.8;
  const installed = new Map<CanvasCardId, { key: string; scale: number }>();
  const installs: { id: CanvasCardId; key: string; scale: number }[] = [];
  const kernel: CanvasRasterKernel = {
    canvas: document.createElement('canvas'),
    readCamera: () => ({ x: 0, y: 0, zoom }),
    readResolution: () => 2,
    isMoving: () => false,
    readRenderStatus: () => ({ limited: false, phase: 'ready', message: null }),
    rasterCards: () => cards.slice(0, visibleCount),
    readCard: id => cards.find(card => card.id === id) ?? null,
    readVisibleCardRegions: id => {
      const card = cards.slice(0, visibleCount).find(item => item.id === id);
      return card ? [{ x: 0, y: 0, width: card.width, height: card.height }] : [];
    },
    readMissingBitmapRegions: (id, key, regions, options) => {
      const existing = installed.get(id);
      if (!existing || existing.key !== key) return regions;
      if (options?.exact) return existing.scale === options.scale ? [] : regions;
      return existing.scale >= (options?.scale ?? 1) ? [] : regions;
    },
    readRasterReceipt: () => null,
    readSettledRaster: () => null,
    closeRasterSource() {},
    setRasterTiles(id, _revision, key, tiles) {
      const scale = tiles[0]?.scale ?? 1;
      installed.set(id, { key, scale });
      installs.push({ id, key, scale });
      return true;
    },
    setRasterScope() {},
    setRasterAwaited() {},
    finishRasterFade() {},
    screenToWorld: point => point,
  };
  const host = document.createElement('div');
  document.body.append(host);
  const raster = createCanvasRasterPresentation({
    host,
    kernel,
    readAppearance: () => ({ dark: false, material: 'paper', overview: 'titles' }),
    createContent: async () => document.createElement('div'),
    reportFailure: vi.fn(),
    suspendWhenHidden: false,
  });
  try {
    raster.refresh();
    await vi.waitFor(() => expect(installs).toHaveLength(40));
    expect(installs.every(item => item.scale === 2)).toBe(true);

    // 可见卡从 40 增到 41：既有 40 张完全不重栅，只补新进视口的那 1 张。
    visibleCount = 41;
    raster.refresh();
    await vi.waitFor(() => expect(installs).toHaveLength(41));
    expect(installs[40]).toMatchObject({ id: 'c41', scale: 2 });

    // 缩小到 0.55（target 1.1 -> tier 1.5 <= 已装入 2）：直接复用高档位图，0 次新增补图。
    zoom = 0.55;
    raster.refresh();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(installs).toHaveLength(41);

    // 准备编辑某张卡：仍强制按精确 camera.zoom * dpr 出图。
    const status = await raster.prepareEditing(cards[0].id);
    expect(status).toBe('ready');
    expect(installs.at(-1)?.id).toBe('c1');
    expect(installs.at(-1)?.scale).toBeCloseTo(1.1, 6);
  } finally {
    raster.dispose();
    host.remove();
  }
});

it('切回画布时无外部引用的自包含文字卡在内容与档位一致时直接复用记住的卡面，不触发重复光栅', async () => {
  const first = createMemory(null);
  const visit1 = track(open({ memory: first.memory }));
  visit1.raster.refresh();
  await vi.waitFor(() => expect(first.settled.has(note.id)).toBe(true));
  const stamp = first.settled.get(note.id);
  expect(stamp).toBeDefined();
  if (!stamp) return;

  let available = true;
  const againMemory: CanvasRasterMemory = {
    ready: Promise.resolve(),
    connect() {},
    remembers: id => id === note.id && available,
    recall(id, _base, authorized) {
      if (id !== note.id || !available) return null;
      if (!authorized) return 'pending';
      available = false;
      return {
        bitmap: { width: 280, height: 180, close() {} },
        portable: stamp.portable,
        scale: stamp.scale,
      };
    },
    forget() {},
    dismiss() {},
    settled() {},
    disconnect() {},
  };
  const visit2 = track(open({ memory: againMemory }));
  visit2.raster.refresh();
  await new Promise(resolve => setTimeout(resolve, 20));
  const noteInstalls = visit2.installs.filter(item => item.id === note.id);
  expect(noteInstalls).toHaveLength(1);
  expect(noteInstalls[0]?.key).not.toBe('remembered');
  // 这张图就是磁盘上的记录，不会再读回，原图可以直接放掉；其余的等记忆记完再放。
  expect(visit2.closed).toEqual([note.id]);
  expect(visit2.raster.readStats().completed).toBe(1); // 仅 report 需要重新光栅
});

it.each([
  { change: '卡面样式没变', next: 'style-a', reused: true },
  { change: '卡面样式更新了', next: 'style-b', reused: false },
])(
  '切回画布时$change：自包含文字卡按样式身份决定直接复用还是重新出图',
  async ({ next, reused }) => {
    const first = createMemory(null);
    track(open({ memory: first.memory })).raster.refresh();
    await vi.waitFor(() => expect(first.settled.has(note.id)).toBe(true));
    const stamp = first.settled.get(note.id);
    if (!stamp) throw new Error('missing stamp');

    cardFaceStyle.version = next;
    let available = true;
    const again: CanvasRasterMemory = {
      ready: Promise.resolve(),
      connect() {},
      remembers: id => id === note.id && available,
      // 与真实卡面记忆一致：出图环境身份（base）对不上的记录不给出。
      recall(id, base, authorized) {
        if (id !== note.id || !available || base !== stamp.base) return null;
        if (!authorized) return 'pending';
        available = false;
        return {
          bitmap: { width: 280, height: 180, close() {} },
          portable: stamp.portable,
          scale: stamp.scale,
        };
      },
      forget() {},
      dismiss() {},
      settled() {},
      disconnect() {},
    };
    const view = track(open({ memory: again }));
    view.raster.refresh();
    await vi.waitFor(() => expect(view.installs.some(item => item.id === note.id)).toBe(true));
    await new Promise(resolve => setTimeout(resolve, 20));
    // 文档卡每次都重新出图；文字卡只在样式变了时才多出一张。
    expect(view.raster.readStats().completed).toBe(reused ? 1 : 2);
  }
);

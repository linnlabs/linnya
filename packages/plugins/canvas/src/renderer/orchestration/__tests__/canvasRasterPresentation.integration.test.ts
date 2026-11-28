// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { CanvasCardSchema, type CanvasCard, type CanvasCardId } from '@plugin/canvas/shared';
import type { CardRasterizer } from '../../capabilities/textRasterization';
import type { CanvasRasterKernel } from '../../definitions/canvasRasterPresentation';
import type { CanvasRasterMemory } from '../../features/rasterMemory';
import { createCanvasRasterPresentation } from '../createCanvasRasterPresentation';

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
    awaited: CanvasCardId[][] = [];
  const kernel: CanvasRasterKernel = {
    canvas: document.createElement('canvas'),
    readCamera: () => ({ x: 0, y: 0, zoom: 1 }),
    readResolution: () => 1,
    isMoving: () => false,
    readRenderStatus: () => ({ limited: false, phase: 'ready', message: null }),
    rasterCards: () => cards,
    readCard: id => cards.find(card => card.id === id) ?? null,
    readVisibleCardRegions: id =>
      cards.flatMap(card =>
        card.id === id ? [{ x: 0, y: 0, width: card.width, height: card.height }] : []
      ),
    readMissingBitmapRegions: (id, key, regions) => (bitmaps.get(id) === key ? [] : regions),
    readRasterReceipt: () => null,
    readSettledRaster: () => null,
    setRasterTiles(id, _revision, key) {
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
  return { kernel, installs, swapped, awaited };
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
  const view = createKernel([note, report]);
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

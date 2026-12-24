import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CanvasCardIdSchema, type CanvasCardId } from '@plugin/canvas/shared';
import {
  CANVAS_RASTER_MEMORY_CARD_PIXELS,
  CANVAS_RASTER_MEMORY_READY_WAIT_MS,
  CANVAS_RASTER_MEMORY_WRITE_DELAY_MS,
  type CanvasRasterMemoryCodec,
  type CanvasRasterMemoryPorts,
  type CanvasRasterMemoryRecord,
  type CanvasRasterMemoryStore,
} from '../definitions/rasterMemory';
import { createCanvasRasterMemory } from '../orchestration/createCanvasRasterMemory';

const id = (value: string): CanvasCardId => CanvasCardIdSchema.parse(value);
const c1 = id('c1'),
  c2 = id('c2');
const bitmap = () => ({ width: 280, height: 180, close: vi.fn() });
const record = (
  cardId: CanvasCardId,
  overrides: Partial<CanvasRasterMemoryRecord> = {}
): CanvasRasterMemoryRecord => ({
  canvasId: 'canvas',
  cardId,
  base: 'light/2x/doc',
  portable: 'light/2x/doc/ready:v1/bucket',
  scale: 1,
  references: ['doc-a'],
  pixels: 50_400,
  bytes: 3,
  savedAt: 1,
  image: new Uint8Array([1, 2, 3]).buffer,
  ...overrides,
});
const stamp = (portable: string, key = 'session-key') => ({
  key,
  base: 'light/2x/doc',
  portable,
  scale: 1,
  pixels: 50_400,
  references: ['doc-a'],
});

function fixture(initial: readonly CanvasRasterMemoryRecord[] | Error = []) {
  const disk = new Map(
    initial instanceof Error ? [] : initial.map(item => [item.cardId, item] as const)
  );
  const store: CanvasRasterMemoryStore = {
    load: vi.fn(async () => {
      if (initial instanceof Error) throw initial;
      return [...disk.values()];
    }),
    save: vi.fn(async item => {
      disk.set(item.cardId, item);
    }),
    remove: vi.fn(async (_canvasId, cardIds) => {
      for (const cardId of cardIds) disk.delete(cardId);
    }),
    prune: vi.fn(async () => undefined),
  };
  const decoded: ReturnType<typeof bitmap>[] = [];
  const settledRasters = new Map<CanvasCardId, string>();
  const codec: CanvasRasterMemoryCodec = {
    capture: vi.fn(tiles =>
      tiles.length ? { pixels: 50_400, encode: async () => new Uint8Array([9, 9]).buffer } : null
    ),
    decode: vi.fn(async () => {
      const next = bitmap();
      decoded.push(next);
      return next;
    }),
  };
  const cards = new Set<CanvasCardId>([c1, c2]),
    closed: CanvasCardId[] = [];
  const tile = { bitmap: bitmap(), x: 0, y: 0, width: 280, height: 180, scale: 1 };
  const ports: CanvasRasterMemoryPorts = {
    readSettled: cardId => {
      const key = settledRasters.get(cardId);
      return key === undefined ? null : { key, tiles: key === 'too-large' ? [] : [tile] };
    },
    closeSource: cardId => closed.push(cardId),
    hasCard: cardId => cards.has(cardId),
    changed: vi.fn(),
  };
  const prepareReferences = vi.fn();
  const memory = createCanvasRasterMemory({ canvasId: 'canvas', store, codec, prepareReferences });
  return {
    memory,
    store,
    codec,
    ports,
    disk,
    decoded,
    settledRasters,
    cards,
    closed,
    prepareReferences,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it('打开时提前确认引用并解码，确认可见后每张卡只给一次上次的画面', async () => {
  const f = fixture([record(c1), record(c2, { references: ['doc-a', 'doc-b'] })]);
  // 记录还没读完：不知道有没有，先当作可能有，让调用方等。
  expect(f.memory.remembers(c1)).toBe(true);
  expect(f.memory.recall(c1, 'light/2x/doc', true)).toBe('pending');
  await f.memory.ready;
  f.memory.connect(f.ports);
  expect(f.prepareReferences).toHaveBeenCalledWith(['doc-a', 'doc-b']);
  expect(f.decoded).toHaveLength(2);

  // 还没确认引用的文档可见：只准备，不给出。
  expect(f.memory.recall(c1, 'light/2x/doc', false)).toBe('pending');
  const remembered = f.memory.recall(c1, 'light/2x/doc', true);
  expect(remembered).toMatchObject({ portable: 'light/2x/doc/ready:v1/bucket', scale: 1 });
  expect(f.memory.remembers(c1)).toBe(false);
  expect(f.memory.recall(c1, 'light/2x/doc', true)).toBeNull();
});

it('主题或尺寸变了、引用的文档不可见时不给旧画面，并删掉记录', async () => {
  const f = fixture([record(c1), record(c2)]);
  await f.memory.ready;
  f.memory.connect(f.ports);

  expect(f.memory.recall(c1, 'dark/2x/doc', true)).toBeNull();
  f.memory.forget(c2);
  expect(f.memory.remembers(c2)).toBe(false);
  await vi.waitFor(() => expect(f.disk.size).toBe(0));
  // 提前解好的位图没人用了，必须关掉。
  expect(f.decoded.every(item => item.close.mock.calls.length === 1)).toBe(true);
});

it('记录读完之前就判定不可见的卡，读完后同样删除且不再给出', async () => {
  const f = fixture([record(c1)]);
  f.memory.forget(c1);
  await f.memory.ready;
  expect(f.memory.remembers(c1)).toBe(false);
  await vi.waitFor(() => expect(f.disk.has(c1)).toBe(false));
});

it('正式图装入并停顿后记下新画面；内容没变不重写，只露出一部分不记，记完才放掉原图', async () => {
  const f = fixture([record(c1)]);
  await f.memory.ready;
  f.memory.connect(f.ports);

  // 内容和采样都与已记的一样：不读回、不写盘。
  f.settledRasters.set(c1, 'session-key');
  f.memory.settled(c1, stamp('light/2x/doc/ready:v1/bucket'));
  // 正式图到了以后，旧画面不再给出。
  expect(f.memory.remembers(c1)).toBe(false);
  await vi.advanceTimersByTimeAsync(CANVAS_RASTER_MEMORY_WRITE_DELAY_MS);
  expect(f.codec.capture).not.toHaveBeenCalled();
  expect(f.closed).toEqual([c1]);

  // 内容变了：记下新画面。
  f.memory.settled(c1, stamp('light/2x/doc/ready:v2/bucket'));
  // c2 只露出一部分，内核给不出整卡位图：这次不记。
  f.memory.settled(c2, stamp('light/2x/doc/ready:v1/bucket'));
  await vi.advanceTimersByTimeAsync(CANVAS_RASTER_MEMORY_WRITE_DELAY_MS);
  await vi.waitFor(() => expect(f.store.save).toHaveBeenCalledTimes(1));
  expect(f.disk.get(c1)).toMatchObject({
    portable: 'light/2x/doc/ready:v2/bucket',
    references: ['doc-a'],
    pixels: 50_400,
    bytes: 2,
  });
  expect(f.disk.has(c2)).toBe(false);
  // c2 补全后还要连同已有的几片一起读回，原图得留着。
  expect(f.closed).toEqual([c1, c1]);
  await vi.waitFor(() => expect(f.store.prune).toHaveBeenCalledTimes(1));
});

it('切回时看得见的卡全部直接复用、一张都不用写：提前解好却没用上的旧画面也会放掉，之后露出再解', async () => {
  const f = fixture([record(c1), record(c2)]);
  await f.memory.ready;
  f.memory.connect(f.ports);
  const visible = f.memory.recall(c1, 'light/2x/doc', true);
  expect(visible).not.toBeNull();
  await vi.advanceTimersByTimeAsync(CANVAS_RASTER_MEMORY_WRITE_DELAY_MS);
  // c1 已交给画布，由画布管；c2 还在视口外。
  expect(f.decoded.map(item => item.close.mock.calls.length)).toEqual([0, 1]);

  expect(f.memory.recall(c2, 'light/2x/doc', true)).toBe('pending');
  await vi.waitFor(() =>
    expect(f.memory.recall(c2, 'light/2x/doc', true)).toMatchObject({ scale: 1 })
  );
});

it('打开得慢也不提前放掉上次的画面：还没有卡来要时不计时，在等引用确认的留到用上', async () => {
  const f = fixture([record(c1), record(c2)]);
  await f.memory.ready;
  f.memory.connect(f.ports);
  // 画布内容还没读完，没有卡来要画面。
  await vi.advanceTimersByTimeAsync(CANVAS_RASTER_MEMORY_WRITE_DELAY_MS * 2);
  // c1 可以直接给；c2 引用的文档过了很久才确认可见。
  expect(f.memory.recall(c2, 'light/2x/doc', false)).toBe('pending');
  expect(f.memory.recall(c1, 'light/2x/doc', true)).toMatchObject({ scale: 1 });
  await vi.advanceTimersByTimeAsync(CANVAS_RASTER_MEMORY_WRITE_DELAY_MS * 2);
  expect(f.memory.recall(c2, 'light/2x/doc', true)).toMatchObject({ scale: 1 });
  // 给出的就是打开时解好的那两张，没有关掉重解。
  expect(f.codec.decode).toHaveBeenCalledTimes(2);
  expect(f.decoded.flatMap(item => item.close.mock.calls)).toEqual([]);
});

it('卡刚露出、旧画面正在现解时赶上清理：解好后照样通知并给出', async () => {
  const f = fixture([record(c1), record(c2)]);
  await f.memory.ready;
  f.memory.connect(f.ports);
  f.memory.recall(c1, 'light/2x/doc', true);
  await vi.advanceTimersByTimeAsync(CANVAS_RASTER_MEMORY_WRITE_DELAY_MS);
  // c2 的预解码画面已放掉，露出后现解。
  const late = bitmap();
  let finish = () => {};
  vi.mocked(f.codec.decode).mockReturnValueOnce(
    new Promise(resolve => {
      finish = () => resolve(late);
    })
  );
  expect(f.memory.recall(c2, 'light/2x/doc', true)).toBe('pending');
  f.memory.settled(c1, stamp('light/2x/doc/ready:v1/bucket'));
  await vi.advanceTimersByTimeAsync(CANVAS_RASTER_MEMORY_WRITE_DELAY_MS);
  vi.mocked(f.ports.changed).mockClear();
  finish();
  await vi.waitFor(() => expect(f.ports.changed).toHaveBeenCalledOnce());
  expect(f.memory.recall(c2, 'light/2x/doc', true)).toMatchObject({ bitmap: late });
  expect(late.close).not.toHaveBeenCalled();
});

it('这一档整卡太大、凑齐了也不会记：只露出一部分就放掉原图，已记的低倍画面照旧留着', async () => {
  const f = fixture([record(c1)]);
  await f.memory.ready;
  f.memory.connect(f.ports);
  f.memory.settled(c1, {
    ...stamp('light/2x/doc/ready:v1/bucket'),
    scale: 8,
    pixels: CANVAS_RASTER_MEMORY_CARD_PIXELS + 1,
  });
  await vi.advanceTimersByTimeAsync(CANVAS_RASTER_MEMORY_WRITE_DELAY_MS);
  expect(f.closed).toEqual([c1]);
  expect(f.disk.get(c1)?.scale).toBe(1);
});

it('高低两档并存时不放原图：低倍这张虽然早已记过，高倍那片还要等补齐后拼起来记', async () => {
  const f = fixture([record(c1)]);
  await f.memory.ready;
  f.memory.connect(f.ports);
  const portable = 'light/2x/doc/ready:v1/bucket';

  // 上半张是放大时出的高倍片，缩小后下半张补了低倍片：内核给不出同一档的整卡。
  f.memory.settled(c1, stamp(portable));
  await vi.advanceTimersByTimeAsync(CANVAS_RASTER_MEMORY_WRITE_DELAY_MS);
  expect(f.closed).toEqual([]);

  // 再放大，下半张也换成高倍：现在才读回、记下、放掉。
  f.settledRasters.set(c1, 'session-key');
  f.memory.settled(c1, { ...stamp(portable), scale: 2 });
  await vi.advanceTimersByTimeAsync(CANVAS_RASTER_MEMORY_WRITE_DELAY_MS);
  await vi.waitFor(() => expect(f.disk.get(c1)?.scale).toBe(2));
  expect(f.closed).toEqual([c1]);
});

it('读回前位图已被更新的出图替换，或卡面超过像素上限时不留过期画面', async () => {
  const f = fixture([record(c1), record(c2)]);
  await f.memory.ready;
  f.memory.connect(f.ports);

  // c1：登记的是旧键，内核里已经是更新的图，等那一次再记。
  f.settledRasters.set(c1, 'newer-key');
  f.memory.settled(c1, stamp('light/2x/doc/ready:v2/bucket', 'older-key'));
  // c2：放大后超过上限，旧记录也删掉，否则下次会先画一张过期的小图。
  f.settledRasters.set(c2, 'too-large');
  f.memory.settled(c2, stamp('light/2x/doc/ready:v1/exact', 'too-large'));
  await vi.advanceTimersByTimeAsync(CANVAS_RASTER_MEMORY_WRITE_DELAY_MS);
  expect(f.store.save).not.toHaveBeenCalled();
  expect(f.disk.get(c1)?.portable).toBe('light/2x/doc/ready:v1/bucket');
  await vi.waitFor(() => expect(f.disk.has(c2)).toBe(false));
  // 太大的卡以后也不会记；c1 要等更新的那一张来登记。
  expect(f.closed).toEqual([c2]);
});

it('关闭画布时把还没写的画面读回来，并删掉已不在画布上的卡', async () => {
  const f = fixture([record(c2)]);
  await f.memory.ready;
  f.memory.connect(f.ports);
  f.settledRasters.set(c1, 'session-key');
  f.memory.settled(c1, stamp('light/2x/doc/ready:v1/bucket'));
  f.cards.delete(c2);

  f.memory.disconnect();
  await vi.waitFor(() => expect(f.disk.has(c1)).toBe(true));
  expect(f.disk.has(c2)).toBe(false);
  // 关闭后解码才完成的位图也要关掉，不能留在内存里。
  expect(f.decoded.every(item => item.close.mock.calls.length === 1)).toBe(true);
});

it('存储读不出时照常打开：没有旧画面可给，之后仍能记下新的', async () => {
  const f = fixture(new Error('quota'));
  await f.memory.ready;
  f.memory.connect(f.ports);
  expect(f.memory.recall(c1, 'light/2x/doc', true)).toBeNull();

  f.settledRasters.set(c1, 'session-key');
  f.memory.settled(c1, stamp('light/2x/doc/ready:v1/bucket'));
  await vi.advanceTimersByTimeAsync(CANVAS_RASTER_MEMORY_WRITE_DELAY_MS);
  await vi.waitFor(() => expect(f.disk.has(c1)).toBe(true));
});

it('记忆迟迟读不完时只等到上限，画布照常打开', async () => {
  const store: CanvasRasterMemoryStore = {
    load: () => new Promise(() => undefined),
    save: vi.fn(),
    remove: vi.fn(),
    prune: vi.fn(),
  };
  const memory = createCanvasRasterMemory({
    canvasId: 'canvas',
    store,
    codec: { capture: () => null, decode: vi.fn() },
    prepareReferences: vi.fn(),
  });
  const opened = vi.fn();
  void memory.ready.then(opened);
  await vi.advanceTimersByTimeAsync(CANVAS_RASTER_MEMORY_READY_WAIT_MS);
  expect(opened).toHaveBeenCalled();
  expect(memory.recall(c1, 'light/2x/doc', true)).toBe('pending');
});

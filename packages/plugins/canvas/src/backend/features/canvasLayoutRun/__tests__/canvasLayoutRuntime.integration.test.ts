import { afterAll, beforeAll, expect, it } from 'vitest';
import { build } from 'esbuild';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CanvasCardIdSchema, CanvasCardSchema, CanvasEdgeSchema, CanvasSnapshotSchema, canvasLineLabelGap, canvasRectanglesOverlap, type CanvasCard, type CanvasLayoutResult, type CanvasSnapshot } from '../../../../shared';
import { createCanvasComputationRuntime } from '../../../capabilities/canvasComputation';

const source = { kind: 'user', conversationId: null, runId: null };
const identity = { schemaVersion: 1, revision: 7, order: 'a0', locked: false, color: 'white', createdBy: source, updatedBy: source, createdAt: 0, updatedAt: 0 };
const card = (index: number) => CanvasCardSchema.parse({ ...identity, id: `c${index}`, type: 'text', order: String(index).padStart(6, '0'), x: index * 10, y: index * 7,
  width: 120 + index % 3 * 30, height: 60 + index % 4 * 70, parentId: null, data: { contentVersion: 1, content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: `真实测高事实 ${index}` }] }] } } });
function fixture(count: number): CanvasSnapshot {
  const cards = Array.from({ length: count }, (_, index) => card(index + 1));
  const edges = cards.slice(1).map((child, index) => CanvasEdgeSchema.parse({ ...identity, id: `e${index + 1}`, type: 'edge', lineStyle: 'curve', direction: 'forward', label: '',
    from: { kind: 'card', cardId: cards[index].id, side: 'auto' }, to: { kind: 'card', cardId: child.id, side: 'auto' } }));
  return CanvasSnapshotSchema.parse({ schemaVersion: 1, documentId: 'layout-test', sequence: 41, elements: [...cards, ...edges] });
}
let temporary = '', workerPath = '', workerStarts = '';
beforeAll(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), 'canvas-layout-test-')); workerPath = path.join(temporary, 'layout-worker.cjs');
  workerStarts = path.join(temporary, 'thread-starts');
  await build({ entryPoints: [fileURLToPath(new URL('../../../orchestration/canvasComputationWorker.ts', import.meta.url))], outfile: workerPath,
    bundle: true, platform: 'node', format: 'cjs', tsconfig: fileURLToPath(new URL('../../../../../tsconfig.json', import.meta.url)),
    banner: { js: `require('node:fs').appendFileSync(${JSON.stringify(workerStarts)}, 'started\\n');` } });
});
afterAll(async () => { await rm(temporary, { recursive: true, force: true }); });

function applyPositions(snapshot: CanvasSnapshot, result: CanvasLayoutResult): CanvasCard[] {
  return snapshot.elements.filter((element): element is CanvasCard => element.type !== 'edge').map(element => {
    const operation = result.operations.find(candidate => candidate.op === 'update' && candidate.id === element.id);
    return operation?.op === 'update' ? CanvasCardSchema.parse({ ...element, ...operation.patch }) : element;
  });
}
it('真实worker三种排布都使用尺寸事实，并保留未选中、锁定与正在编辑的卡', async () => {
  const original = fixture(8);
  original.elements[6].locked = true;
  const targets = original.elements.filter((element): element is CanvasCard => element.type !== 'edge').slice(0, 7).map(element => element.id);
  const runtime = createCanvasComputationRuntime({ workerPath });
  try {
    for (const algorithm of ['tree', 'grid', 'layered'] as const) {
      const result = await runtime.layout({ requestId: `scope-${algorithm}`, snapshot: original, algorithm, direction: 'right', elementIds: targets, protectedElementIds: ['c6'] });
      expect(result.sequence).toBe(41);
      expect(result.computation).toMatchObject({ requestId: `scope-${algorithm}`, origin: 'node-worker', sequence: 41, algorithm });
      expect(result.computation.executionMs).toBeGreaterThan(0);
      expect(result.operations.every(operation => operation.op === 'update' && operation.baseRevision === 7)).toBe(true);
      const after = applyPositions(original, result);
      for (const id of ['c6', 'c7', 'c8']) expect(after.find(element => element.id === id)).toEqual(original.elements.find(element => element.id === id));
      for (let i = 0; i < 5; i++) for (let j = i + 1; j < after.length; j++) expect(canvasRectanglesOverlap(after[i], after[j])).toBe(false);
      expect(after.map(element => element.data)).toEqual(original.elements.filter((element): element is CanvasCard => element.type !== 'edge').map(element => element.data));
      expect(result.diagnostics.map(diagnostic => diagnostic.code)).toContain('locked');
      expect(result.diagnostics.map(diagnostic => diagnostic.code)).toContain('editing');
    }
  } finally { await runtime.dispose(); }
});
it('有环与多父节点时保留图事实，只选择先到的树父节点', async () => {
  const snapshot = fixture(3), cards = snapshot.elements.filter((element): element is CanvasCard => element.type !== 'edge');
  snapshot.elements.push(CanvasEdgeSchema.parse({ ...identity, id: 'e3', type: 'edge', lineStyle: 'curve', direction: 'forward', label: '保留环',
    from: { kind: 'card', cardId: cards[2].id, side: 'auto' }, to: { kind: 'card', cardId: cards[0].id, side: 'auto' } }));
  const runtime = createCanvasComputationRuntime({ workerPath });
  try {
    const result = await runtime.layout({ requestId: 'tree-41', snapshot, algorithm: 'tree', direction: 'down' });
    expect(result.diagnostics.some(diagnostic => diagnostic.code === 'cycle_or_multiple_parents')).toBe(true);
    expect(result.operations.every(operation => operation.op === 'update' && Object.keys(operation.patch).every(key => key === 'x' || key === 'y'))).toBe(true);
    expect(snapshot.elements.filter(element => element.type === 'edge')).toHaveLength(3);
  } finally { await runtime.dispose(); }
});
it('线带标签时树与分层排布把层距拉开到放得下标签和两侧箭头', async () => {
  const label = '原材料价格上涨导致成本增加';
  const snapshot = fixture(3);
  for (const element of snapshot.elements) if (element.type === 'edge') element.label = label;
  const runtime = createCanvasComputationRuntime({ workerPath });
  try {
    for (const algorithm of ['tree', 'layered'] as const) {
      const cards = applyPositions(snapshot, await runtime.layout({ requestId: `labelled-${algorithm}`, snapshot, algorithm, direction: 'right' }))
        .sort((left, right) => left.x - right.x);
      for (let index = 1; index < cards.length; index++)
        expect(cards[index].x - (cards[index - 1].x + cards[index - 1].width)).toBeGreaterThanOrEqual(canvasLineLabelGap(label, 'horizontal'));
    }
  } finally { await runtime.dispose(); }
});
it('12000长链不耗尽调用栈；中断真实计算后下一请求保留自己的序号', async () => {
  const snapshot = fixture(12000), runtime = createCanvasComputationRuntime({ workerPath });
  try {
    const result = await runtime.layout({ requestId: 'tree-41', snapshot, algorithm: 'tree', direction: 'right' });
    expect(result.operations.length).toBeGreaterThanOrEqual(11999);
    const controller = new AbortController();
    const cancelled = runtime.layout({ requestId: 'cancel-41', snapshot, algorithm: 'layered', direction: 'right' }, controller.signal);
    controller.abort(); await expect(cancelled).rejects.toBeDefined();
    const next = await runtime.layout({ requestId: 'after-cancel-42', snapshot: { ...fixture(3), sequence: 42 }, algorithm: 'grid', direction: 'down' });
    expect(next.sequence).toBe(42); expect(next.computation.requestId).toBe('after-cancel-42'); expect(next.computation.sequence).toBe(42); expect(next.operations.length).toBeGreaterThan(0);
  } finally { await runtime.dispose(); }
}, 15000);
it('check经同一真实计算worker读取精确快照，报告重叠而不移动卡片', async () => {
  const snapshot = fixture(3), before = JSON.stringify(snapshot), runtime = createCanvasComputationRuntime({ workerPath });
  try {
    const result = await runtime.check(snapshot);
    expect(result.sequence).toBe(41); expect(result.cardCount).toBe(3); expect(result.edgeCount).toBe(2);
    expect(result.overlapCount).toBeGreaterThan(0); expect(result.overlaps.length).toBeGreaterThan(0);
    expect(JSON.stringify(snapshot)).toBe(before);
  } finally { await runtime.dispose(); }
});

it('连续任务复用真实线程；运行中取消终止旧线程再执行下一快照', async () => {
  const runtime = createCanvasComputationRuntime({ workerPath });
  const readStarts = async () => (await readFile(workerStarts, 'utf8')).split('\n').filter(Boolean).length;
  try {
    await runtime.check(fixture(3)); const first = await readStarts();
    for (let sequence = 50; sequence < 54; sequence++) {
      const result = await runtime.check({ ...fixture(3), sequence }); expect(result.sequence).toBe(sequence);
    }
    expect(await readStarts()).toBe(first);
    const controller = new AbortController();
    const cancelled = runtime.layout({ requestId: 'cancel-warm', snapshot: fixture(12000), algorithm: 'layered', direction: 'right' }, controller.signal);
    const after = runtime.check({ ...fixture(3), sequence: 99 });
    controller.abort();
    await expect(cancelled).rejects.toBeDefined();
    expect((await after).sequence).toBe(99);
    expect(await readStarts()).toBe(first + 1);
  } finally { await runtime.dispose(); }
}, 15_000);
it('空闲退出后重新加载计算线程，关停后不再接单', async () => {
  const runtime = createCanvasComputationRuntime({ workerPath, idleTimeoutMs: 30 });
  const snapshot = fixture(4);
  try {
    const result = await runtime.layout({ requestId: 'before-idle', snapshot, algorithm: 'layered', direction: 'right' });
    const firstStarts = await readFile(workerStarts, 'utf8');
    await new Promise(resolve => setTimeout(resolve, 65));
    const next = await runtime.layout({ requestId: 'after-idle', snapshot, algorithm: 'layered', direction: 'right' });
    expect(next.operations).toEqual(result.operations);
    expect(await readFile(workerStarts, 'utf8')).toBe(firstStarts + 'started\n');
  } finally { await runtime.dispose(); }
  await expect(runtime.check(snapshot)).rejects.toThrow('canvas_layout_disposed');
});
it('按分区排布：区内连线卡成行、无连线卡成格，分区收紧后按阅读顺序紧挨着，区外卡避开分区', async () => {
  const section = (index: number, x: number, y: number) => CanvasCardSchema.parse({ ...identity, id: `c${index}`, type: 'section', order: String(index).padStart(6, '0'),
    x, y, width: 360, height: 240, parentId: null, data: { title: `区${index}` } });
  const member = (index: number, parent: number, x: number, y: number) => CanvasCardSchema.parse({ ...card(index), x, y, parentId: `c${parent}` });
  const link = (index: number, from: number, to: number) => CanvasEdgeSchema.parse({ ...identity, id: `e${index}`, type: 'edge', lineStyle: 'curve', direction: 'forward', label: '',
    from: { kind: 'card', cardId: `c${from}`, side: 'auto' }, to: { kind: 'card', cardId: `c${to}`, side: 'auto' } });
  // 新增时的临时位置故意拉得很开：排布结果必须与它无关。
  const snapshot = CanvasSnapshotSchema.parse({ schemaVersion: 1, documentId: 'sections', sequence: 3, elements: [
    section(1, 0, 0), member(2, 1, 9000, 40), member(3, 1, 200, 8000), member(4, 1, -4000, 300), member(5, 1, 50, 50),
    section(6, 20000, 0), member(7, 6, 20100, 100), member(8, 6, 20400, 5000),
    card(9), link(1, 2, 3), link(2, 3, 4)] });
  const runtime = createCanvasComputationRuntime({ workerPath });
  try {
    const result = await runtime.layout({ requestId: 'sections', snapshot, algorithm: 'layered', direction: 'right' });
    const after = applyPositions(snapshot, result), at = (id: string) => after.find(element => element.id === id)!;
    const inside = (child: string, parent: string) => { const c = at(child), p = at(parent);
      return c.x >= p.x + 24 && c.y >= p.y + 48 && c.x + c.width <= p.x + p.width - 24 + 0.5 && c.y + c.height <= p.y + p.height - 24 + 0.5; };
    for (const [child, parent] of [['c2', 'c1'], ['c3', 'c1'], ['c4', 'c1'], ['c5', 'c1'], ['c7', 'c6'], ['c8', 'c6']]) expect(inside(child, parent), `${child} in ${parent}`).toBe(true);
    // 连成链的三张卡在同一行从左到右；无连线的 c5 排在链下方。
    expect(new Set(['c2', 'c3', 'c4'].map(id => at(id).y + at(id).height / 2)).size).toBe(1);
    expect(at('c2').x).toBeLessThan(at('c3').x); expect(at('c3').x).toBeLessThan(at('c4').x);
    expect(at('c5').y).toBeGreaterThan(Math.max(...['c2', 'c3', 'c4'].map(id => at(id).y + at(id).height)));
    // 分区收紧：成员外框加内边距正好是分区大小。
    const tight = (parent: string, members: string[]) => { const p = at(parent);
      expect(Math.min(...members.map(id => at(id).x))).toBeCloseTo(p.x + 24); expect(Math.max(...members.map(id => at(id).x + at(id).width))).toBeCloseTo(p.x + p.width - 24);
      expect(Math.min(...members.map(id => at(id).y))).toBeCloseTo(p.y + 48); expect(Math.max(...members.map(id => at(id).y + at(id).height))).toBeCloseTo(p.y + p.height - 24); };
    tight('c1', ['c2', 'c3', 'c4', 'c5']); tight('c6', ['c7', 'c8']);
    // 两区紧挨着：不重叠，间隔只有一道窄缝。
    const [a, b] = [at('c1'), at('c6')];
    expect(canvasRectanglesOverlap(a, b)).toBe(false);
    expect(Math.min(Math.abs(b.x - (a.x + a.width)), Math.abs(b.y - (a.y + a.height)))).toBeCloseTo(24);
    for (const id of ['c1', 'c6']) expect(canvasRectanglesOverlap(at('c9'), at(id))).toBe(false);
  } finally { await runtime.dispose(); }
});
it('只整理分区时成员随框整体平移，区内摆放与分区大小不变；区内有锁定成员的分区留在原地', async () => {
  const section = (index: number, x: number, y: number, height: number) => CanvasCardSchema.parse({ ...identity, id: `c${index}`, type: 'section', order: String(index).padStart(6, '0'),
    x, y, width: 500, height, parentId: null, data: { title: `区${index}` } });
  const member = (index: number, parent: number, x: number, y: number) => CanvasCardSchema.parse({ ...card(index), x, y, parentId: `c${parent}` });
  // 区1 长高后压住了下面的区4。
  const snapshot = CanvasSnapshotSchema.parse({ schemaVersion: 1, documentId: 'section-move', sequence: 5, elements: [
    section(1, 0, 0, 900), member(2, 1, 30, 70), member(3, 1, 260, 600),
    section(4, 0, 500, 400), member(5, 4, 40, 560), member(6, 4, 300, 700)] });
  const runtime = createCanvasComputationRuntime({ workerPath });
  try {
    const result = await runtime.layout({ requestId: 'section-move', snapshot, algorithm: 'layered', direction: 'right', elementIds: [CanvasCardIdSchema.parse('c1'), CanvasCardIdSchema.parse('c4')] });
    const before = (id: string) => snapshot.elements.find(element => element.id === id) as CanvasCard;
    const after = applyPositions(snapshot, result), at = (id: string) => after.find(element => element.id === id)!;
    expect(canvasRectanglesOverlap(at('c1'), at('c4'))).toBe(false);
    for (const [child, parent] of [['c2', 'c1'], ['c3', 'c1'], ['c5', 'c4'], ['c6', 'c4']]) {
      expect(at(child).x - at(parent).x, child).toBe(before(child).x - before(parent).x);
      expect(at(child).y - at(parent).y, child).toBe(before(child).y - before(parent).y);
    }
    for (const id of ['c1', 'c4']) expect([at(id).width, at(id).height]).toEqual([before(id).width, before(id).height]);
    expect(result.operations.every(operation => operation.op === 'update' && operation.baseRevision === 7)).toBe(true);

    const pinned = CanvasSnapshotSchema.parse({ ...snapshot, elements: snapshot.elements.map(element => element.id === 'c3' ? { ...element, locked: true } : element) });
    const kept = applyPositions(pinned, await runtime.layout({ requestId: 'section-pinned', snapshot: pinned, algorithm: 'layered', direction: 'right', elementIds: [CanvasCardIdSchema.parse('c1'), CanvasCardIdSchema.parse('c4')] }));
    const still = (id: string) => kept.find(element => element.id === id)!;
    for (const id of ['c1', 'c2', 'c3']) expect(still(id)).toMatchObject({ x: before(id).x, y: before(id).y, width: before(id).width, height: before(id).height });
    expect(canvasRectanglesOverlap(still('c1'), still('c4'))).toBe(false);
    expect(still('c5').y - still('c4').y).toBe(before('c5').y - before('c4').y);
  } finally { await runtime.dispose(); }
});

/** 七个分区、每区四张卡，初始位置是一条拉得很开的横排；区 k 的 ID 是 c{k}0，成员 c{k}1–c{k}4。 */
function sectionFlow(links: readonly (readonly [number, number])[], locked: readonly number[] = []): CanvasSnapshot {
  const elements: unknown[] = [];
  for (let k = 1; k <= 7; k++) {
    elements.push({ ...identity, id: `c${k}0`, type: 'section', order: String(k * 10).padStart(6, '0'), x: (k - 1) * 3000, y: 0, width: 360, height: 240, parentId: null, data: { title: `区${k}` } });
    for (let i = 1; i <= 4; i++) elements.push({ ...card(k * 10 + i), x: (k - 1) * 3000 + 40, y: 80 + i * 400, parentId: `c${k}0`, locked: locked.includes(k * 10 + i) });
  }
  links.forEach(([from, to], index) => elements.push({ ...identity, id: `e${index + 1}`, type: 'edge', lineStyle: 'curve', direction: 'forward', label: '',
    from: { kind: 'card', cardId: `c${from}`, side: 'auto' }, to: { kind: 'card', cardId: `c${to}`, side: 'auto' } }));
  return CanvasSnapshotSchema.parse({ schemaVersion: 1, documentId: 'section-flow', sequence: 8, elements });
}
const flowSections = ['c10', 'c20', 'c30', 'c40', 'c50', 'c60', 'c70'];
/** 分区按排布后的位置归成行（direction=down 时归成列），每行里是阅读顺序上的分区 ID。 */
function sectionLines(after: readonly CanvasCard[], direction: 'right' | 'down' = 'right'): string[][] {
  const lines = new Map<number, CanvasCard[]>();
  for (const section of after.filter(element => element.type === 'section')) {
    const key = direction === 'right' ? section.y : section.x;
    lines.set(key, [...(lines.get(key) ?? []), section]);
  }
  return [...lines].sort(([a], [b]) => a - b).map(([, line]) => line.sort((a, b) => (direction === 'right' ? a.x - b.x : a.y - b.y)).map(section => section.id));
}
it('调用方指定每行几个分区：七个区一行排完、每行三个、向下时一列排完；不指定时仍按面积折行', async () => {
  const snapshot = sectionFlow([]), runtime = createCanvasComputationRuntime({ workerPath });
  const arrange = async (options: { direction?: 'right' | 'down'; sectionsPerLine?: number }) =>
    applyPositions(snapshot, await runtime.layout({ requestId: `flow-${JSON.stringify(options)}`, snapshot, algorithm: 'layered', direction: 'right', ...options }));
  try {
    const oneLine = await arrange({ sectionsPerLine: 7 });
    expect(sectionLines(oneLine)).toEqual([flowSections]);
    // 一行里仍然紧挨着：相邻两区之间只有一道窄缝，成员都在各自的区里。
    const at = (id: string) => oneLine.find(element => element.id === id)!;
    for (let index = 1; index < flowSections.length; index++) expect(at(flowSections[index]).x - (at(flowSections[index - 1]).x + at(flowSections[index - 1]).width)).toBeCloseTo(24);
    for (const member of oneLine.filter(element => element.parentId)) {
      const section = at(member.parentId!);
      expect(member.x >= section.x + 24 && member.y >= section.y + 48 && member.x + member.width <= section.x + section.width - 24 + 0.5 && member.y + member.height <= section.y + section.height - 24 + 0.5, member.id).toBe(true);
    }
    // 给的个数不小于分区数也是一行排完；给 3 就每行三个，最后一行放剩下的。
    expect(sectionLines(await arrange({ sectionsPerLine: 100 }))).toEqual([flowSections]);
    expect(sectionLines(await arrange({ sectionsPerLine: 3 }))).toEqual([['c10', 'c20', 'c30'], ['c40', 'c50', 'c60'], ['c70']]);
    // direction=down 时数的是每列。
    expect(sectionLines(await arrange({ direction: 'down', sectionsPerLine: 7 }), 'down')).toEqual([flowSections]);
    expect(sectionLines(await arrange({ direction: 'down', sectionsPerLine: 4 }), 'down')).toEqual([['c10', 'c20', 'c30', 'c40'], ['c50', 'c60', 'c70']]);
    // 不指定：这份夹具按面积规则折成 4 + 3，与加这个选项之前相同。
    expect(sectionLines(await arrange({}))).toEqual([['c10', 'c20', 'c30', 'c40'], ['c50', 'c60', 'c70']]);
  } finally { await runtime.dispose(); }
});
it('区内网格卡的先后跟随跨区连线：连线不再交叉，没有跨区连线的卡留在原格；不要求时仍按卡片顺序', async () => {
  // 跨区连线故意与卡片顺序相反；c14、c24 没有连线；区 3 里 c31→c32 是区内连线。
  const links = [[11, 23], [12, 22], [13, 21], [21, 34], [22, 33], [41, 52], [42, 51], [31, 32]] as const;
  const snapshot = sectionFlow(links), runtime = createCanvasComputationRuntime({ workerPath });
  const options = { snapshot, algorithm: 'layered', direction: 'right', columns: 1, sectionsPerLine: 7 } as const;
  /** 两条都连着同一对分区的线，两端的上下次序相反就是交叉。 */
  const crossings = (after: readonly CanvasCard[]) => {
    const at = (id: number) => after.find(element => element.id === `c${id}`)!;
    const between = links.filter(([from, to]) => at(from).parentId !== at(to).parentId);
    let count = 0;
    for (let i = 0; i < between.length; i++) for (let j = i + 1; j < between.length; j++) {
      const [a, b] = between[i], [c, d] = between[j];
      if (at(a).parentId === at(c).parentId && at(b).parentId === at(d).parentId && (at(a).y - at(c).y) * (at(b).y - at(d).y) < 0) count++;
    }
    return count;
  };
  const column = (after: readonly CanvasCard[], section: string, ids: readonly number[]) => after.filter(element => element.parentId === section && ids.includes(Number(element.id.slice(1)))).sort((a, b) => a.y - b.y).map(element => element.id);
  try {
    const plain = applyPositions(snapshot, await runtime.layout({ ...options, requestId: 'links-plain' }));
    expect(column(plain, 'c20', [21, 22, 23, 24])).toEqual(['c21', 'c22', 'c23', 'c24']);
    expect(crossings(plain)).toBeGreaterThan(0);

    const result = await runtime.layout({ ...options, requestId: 'links-follow', followSectionLinks: true });
    const followed = applyPositions(snapshot, result);
    expect(crossings(followed)).toBe(0);
    // 区 2 的三张卡倒过来贴着区 1 里连到的卡；没有连线的 c24 仍在第四格。
    expect(column(followed, 'c20', [21, 22, 23, 24])).toEqual(['c23', 'c22', 'c21', 'c24']);
    // 区 3 里有区内连线的两张卡仍由所选算法排成一行；其余两张在下方跟着区 2 调换。
    expect(followed.find(element => element.id === 'c31')!.x).toBeLessThan(followed.find(element => element.id === 'c32')!.x);
    expect(column(followed, 'c30', [33, 34])).toEqual(['c33', 'c34']);
    expect(column(followed, 'c50', [51, 52])).toEqual(['c52', 'c51']);
    // 没有跨区连线的分区与不要求时完全一样。
    for (const id of ['c61', 'c62', 'c63', 'c64', 'c71', 'c72', 'c73', 'c74']) {
      const before = plain.find(element => element.id === id)!, after = followed.find(element => element.id === id)!;
      expect([after.y - followed.find(element => element.id === after.parentId)!.y, after.x - followed.find(element => element.id === after.parentId)!.x], id)
        .toEqual([before.y - plain.find(element => element.id === before.parentId)!.y, before.x - plain.find(element => element.id === before.parentId)!.x]);
    }
    // 结果仍只有位置，分区另带收紧后的宽高。
    for (const operation of result.operations) {
      const section = snapshot.elements.find(element => element.id === operation.id)!.type === 'section';
      expect(Object.keys(operation.patch).every(key => key === 'x' || key === 'y' || (section && (key === 'width' || key === 'height'))), operation.id).toBe(true);
    }
    expect(followed.map(element => element.data)).toEqual(snapshot.elements.filter(element => element.type !== 'edge').map(element => element.data));
  } finally { await runtime.dispose(); }
});
it('一行排完并跟随连线时，区内有锁定成员的分区仍留在原地，其余分区绕开它，锁定的卡照样给别的区当参照', async () => {
  // 区 2 的 c22 锁定；区 3 的 c31、c32 分别连到区 2 的 c23、c22。
  const snapshot = sectionFlow([[23, 31], [22, 32]], [22]), runtime = createCanvasComputationRuntime({ workerPath });
  const before = (id: string) => snapshot.elements.find(element => element.id === id) as CanvasCard;
  try {
    const result = await runtime.layout({ requestId: 'flow-pinned', snapshot, algorithm: 'layered', direction: 'right', columns: 1, sectionsPerLine: 7, followSectionLinks: true });
    const after = applyPositions(snapshot, result), at = (id: string) => after.find(element => element.id === id)!;
    for (const id of ['c20', 'c22']) expect(at(id)).toEqual(before(id));
    expect(result.diagnostics.map(diagnostic => diagnostic.code)).toContain('locked');
    // 其余六个区仍排成一行，都不压在留在原地的区 2 上。
    expect(sectionLines(after.filter(element => element.id !== 'c20'))).toEqual([flowSections.filter(id => id !== 'c20')]);
    for (const id of flowSections.filter(id => id !== 'c20')) expect(canvasRectanglesOverlap(at(id), at('c20')), id).toBe(false);
    // 区 2 里锁定的 c22 留在上方原位，可移动的 c23 重排在它下方：区 3 跟着把 c32 排到 c31 上面。
    expect(at('c22').y).toBeLessThan(at('c23').y);
    expect(at('c32').y).toBeLessThan(at('c31').y);
  } finally { await runtime.dispose(); }
});

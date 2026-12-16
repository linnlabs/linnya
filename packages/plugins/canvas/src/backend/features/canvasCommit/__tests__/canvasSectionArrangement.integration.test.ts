import Database from 'better-sqlite3';
import { adaptPluginMigrationDatabase } from 'src/features/plugins/infrastructure/sqlite/plugin-migration.runner';
import { describe, expect, it } from 'vitest';
import { canvasPluginMigrations } from '../../../persistence/migrations';
import { createEmptyCanvasDocument, readCanvasCommitState, readCanvasSnapshot } from '../persistence/canvasRepository';
import { commitCanvasOperations } from '../orchestration/commitCanvasOperations';
import { planCanvasCommit } from '../functions/planCanvasCommit';
import { planCanvasLayout } from '../../canvasLayoutRun';
import { bindCanvasLayout, resolveCanvasLayoutOptions } from '../../canvasWrite';
import {
  createCanvasPlainTextDocument,
  type CanvasCard,
  type CanvasCommand,
  type CanvasElement,
  type CanvasLayoutRequest,
  type CanvasSnapshot,
} from '../../../../shared';
import type { CanvasCommitActor } from '../definitions/canvasCommit';

const agent: CanvasCommitActor = { source: { kind: 'agent', conversationId: 'conversation', runId: 'run' }, viewId: 'agent' };
const layered: Parameters<typeof planCanvasLayout>[1] = async cards => cards.map((card, index) => ({ id: card.id, x: index * 300, y: 0 }));
type Arrangement = Pick<CanvasLayoutRequest, 'algorithm' | 'direction' | 'columns'>;

function fixture() {
  const database = new Database(':memory:');
  database.pragma('foreign_keys = ON');
  database.exec('CREATE TABLE workspace_nodes (id TEXT PRIMARY KEY)');
  for (const migration of canvasPluginMigrations) migration.up(adaptPluginMigrationDatabase(database));
  database.prepare('INSERT INTO workspace_nodes VALUES (?)').run('canvas');
  createEmptyCanvasDocument(database, 'canvas');
  return database;
}

/** 29 张卡（第一张落在空画布原点）加 7 个带成员的分区，同一批创建。 */
function seedOperations(): CanvasCommand[] {
  const cards: CanvasCommand[] = Array.from({ length: 29 }, (_, index) => ({
    op: 'addText', ref: `$card${index}`, content: createCanvasPlainTextDocument(`卡片 ${index + 1}`), width: 240, height: 98,
  }));
  const sections: CanvasCommand[] = Array.from({ length: 7 }, (_, section) => ({
    op: 'addSection', ref: `$section${section}`, title: `分区 ${section + 1}`, width: 360, height: 240,
    members: Array.from({ length: 29 }, (_, index) => index).filter(index => index % 7 === section).map(index => `$card${index}`),
  }));
  return [...cards, ...sections];
}

function expectMembersInsideSections(elements: readonly CanvasElement[]) {
  const sections = new Map(elements.flatMap(element => (element.type === 'section' ? [[element.id, element] as const] : [])));
  const members = elements.filter((element): element is CanvasCard => element.type !== 'edge' && element.type !== 'section' && element.parentId !== null);
  expect(members.length).toBeGreaterThan(0);
  for (const card of members) {
    const section = sections.get(card.parentId!);
    expect(section, card.id).toBeDefined();
    expect({ id: card.id, inside: card.x >= section!.x && card.y >= section!.y && card.x + card.width <= section!.x + section!.width && card.y + card.height <= section!.y + section!.height }).toEqual({ id: card.id, inside: true });
  }
}

const snapshotOf = (elements: readonly CanvasElement[], sequence: number): CanvasSnapshot => ({ schemaVersion: 1, documentId: 'canvas', sequence, elements: [...elements] });

describe('arranging sections created in the same batch', () => {
  it.each<Arrangement>([
    { algorithm: 'grid', direction: 'right', columns: 1 },
    { algorithm: 'layered', direction: 'right' },
  ])('keeps a member whose computed position is unchanged inside its moved section ($algorithm)', async arrangement => {
    const database = fixture();
    try {
      commitCanvasOperations({ database, actor: agent, now: 1, request: { documentId: 'canvas', requestId: 'seed', operations: seedOperations() } });
      const before = readCanvasSnapshot(database, 'canvas');
      const layout = await planCanvasLayout({ ...arrangement, requestId: 'arrange', snapshot: before }, layered);
      const bound = bindCanvasLayout(layout, {});
      commitCanvasOperations({ database, actor: agent, now: 2, request: { documentId: 'canvas', requestId: 'arrange', operations: bound.operations, layoutGroups: bound.layoutGroups } });
      expectMembersInsideSections(readCanvasSnapshot(database, 'canvas').elements);
    } finally { database.close(); }
  });

  it('moves an unchanged member with its section when an obstacle appears after the calculation', async () => {
    const database = fixture();
    try {
      commitCanvasOperations({ database, actor: agent, now: 1, request: { documentId: 'canvas', requestId: 'seed', operations: seedOperations() } });
      const before = readCanvasSnapshot(database, 'canvas');
      const layout = await planCanvasLayout({ algorithm: 'grid', direction: 'right', columns: 1, requestId: 'arrange', snapshot: before }, layered);
      const unchanged = before.elements.filter(element => element.type === 'text' && !layout.operations.some(move => move.id === element.id));
      expect(unchanged.map(element => element.id)).toContain('c1');
      const firstSection = layout.operations.find(move => before.elements.find(element => element.id === move.id)?.type === 'section');
      const user: CanvasCommitActor = { source: { kind: 'user', conversationId: null, runId: null }, viewId: 'view' };
      commitCanvasOperations({ database, actor: user, now: 2, request: { documentId: 'canvas', requestId: 'obstacle', operations: [
        { op: 'addText', content: createCanvasPlainTextDocument('后来的卡'), x: Number(firstSection?.patch.x) + 400, y: Number(firstSection?.patch.y) + 60, width: 240, height: 98 },
      ] } });
      const bound = bindCanvasLayout(layout, {});
      const result = commitCanvasOperations({ database, actor: agent, now: 3, request: { documentId: 'canvas', requestId: 'arrange', operations: bound.operations, layoutGroups: bound.layoutGroups } });
      expect(result.results.some(item => item.reason === 'placed_around_current_obstacle')).toBe(true);
      const after = readCanvasSnapshot(database, 'canvas').elements;
      expectMembersInsideSections(after);
      expect(after.find(element => element.id === 'c1')).not.toMatchObject({ x: 0, y: 0 });
    } finally { database.close(); }
  });

  it('keeps members inside their sections when the arrangement ends the creating batch', async () => {
    const database = fixture();
    try {
      const operations = seedOperations();
      const state = readCanvasCommitState(database, 'canvas');
      const preview = planCanvasCommit({ state, operations, actor: agent, origin: 'preview', claims: [], now: 1 });
      const planned = snapshotOf(preview.state.elements.map(row => row.element), preview.state.sequence);
      const options = resolveCanvasLayoutOptions({ algorithm: 'grid', direction: 'right', columns: 1 }, preview.refs);
      const layout = await planCanvasLayout({ ...options, requestId: 'apply', snapshot: planned }, layered);
      const bound = bindCanvasLayout(layout, preview.refs);
      commitCanvasOperations({ database, actor: agent, now: 1, request: { documentId: 'canvas', requestId: 'apply', operations: [...operations, ...bound.operations], layoutGroups: bound.layoutGroups } });
      expectMembersInsideSections(readCanvasSnapshot(database, 'canvas').elements);
    } finally { database.close(); }
  });

  it('puts the sections of the creating batch on one line and orders their members by the links between sections', async () => {
    const database = fixture();
    try {
      // 每个区的第 j 张卡连到下一个区的倒数第 j 张：按卡片顺序排，相邻两区之间的线全部交叉。
      const links: (readonly [number, number])[] = [];
      for (let section = 0; section < 6; section++) for (let j = 0; j < 4; j++) links.push([section + 7 * j, section + 1 + 7 * (3 - j)]);
      const operations: CanvasCommand[] = [...seedOperations(), ...links.map(([from, to]): CanvasCommand => ({ op: 'connect', from: `$card${from}`, to: `$card${to}`, label: '', direction: 'forward', lineStyle: 'curve', linePattern: 'solid' }))];
      const preview = planCanvasCommit({ state: readCanvasCommitState(database, 'canvas'), operations, actor: agent, origin: 'preview', claims: [], now: 1 });
      const planned = snapshotOf(preview.state.elements.map(row => row.element), preview.state.sequence);
      const options = resolveCanvasLayoutOptions({ algorithm: 'layered', direction: 'right', columns: 1, sectionsPerLine: 7, followSectionLinks: true }, preview.refs);
      const layout = await planCanvasLayout({ ...options, requestId: 'flow', snapshot: planned }, layered);
      const bound = bindCanvasLayout(layout, preview.refs);
      const committed = commitCanvasOperations({ database, actor: agent, now: 1, request: { documentId: 'canvas', requestId: 'flow', operations: [...operations, ...bound.operations], layoutGroups: bound.layoutGroups } });
      const after = readCanvasSnapshot(database, 'canvas').elements;
      expectMembersInsideSections(after);
      // 七个区在提交后的画布上同一行、从左到右互不重叠。
      const sections = after.filter((element): element is CanvasCard => element.type === 'section').sort((a, b) => a.x - b.x);
      expect(sections).toHaveLength(7);
      expect(new Set(sections.map(section => section.y)).size).toBe(1);
      for (let index = 1; index < sections.length; index++) expect(sections[index].x).toBeGreaterThanOrEqual(sections[index - 1].x + sections[index - 1].width);
      // 每条跨区连线两端在各自区里的上下名次相同：线与线不交叉。
      const id = (index: number) => committed.refs[`$card${index}`];
      const rank = (index: number) => { const card = after.find(element => element.id === id(index)) as CanvasCard;
        return after.filter((element): element is CanvasCard => element.type === 'text' && element.parentId === card.parentId && links.some(link => link.some(end => id(end) === element.id)) && element.y < card.y).length; };
      for (const [from, to] of links) expect(rank(to), `card${from}→card${to}`).toBe(rank(from));
    } finally { database.close(); }
  });
});

describe('arranging cards whose computed position equals their current one', () => {
  /** 6 张同尺寸卡排成一行，第一张在原点：网格排布时它的格子恰好就是原位置，不会有更新。 */
  const user: CanvasCommitActor = { source: { kind: 'user', conversationId: null, runId: null }, viewId: 'view' };
  function seedRow(database: ReturnType<typeof fixture>) {
    commitCanvasOperations({ database, actor: user, now: 1, request: { documentId: 'canvas', requestId: 'seed', operations: Array.from({ length: 6 }, (_, index) => ({
      op: 'addText', content: createCanvasPlainTextDocument(`测点 ${index + 1}`), x: index * 250, y: 0, width: 215, height: 120,
    })) } });
    return readCanvasSnapshot(database, 'canvas');
  }
  const position = (elements: readonly CanvasElement[], id: string) => {
    const card = elements.find(element => element.id === id);
    if (!card || card.type === 'edge') throw new Error(`missing ${id}`);
    return { x: card.x, y: card.y };
  };

  it('grid keeps the first card in the first cell instead of pushing the rest one row away from it', async () => {
    const database = fixture();
    try {
      const before = seedRow(database);
      const layout = await planCanvasLayout({ algorithm: 'grid', direction: 'right', requestId: 'arrange', snapshot: before }, layered);
      expect(layout.operations.some(move => move.id === 'c1')).toBe(false);
      const bound = bindCanvasLayout(layout, {});
      const result = commitCanvasOperations({ database, actor: agent, now: 2, request: { documentId: 'canvas', requestId: 'arrange', operations: bound.operations, layoutGroups: bound.layoutGroups } });
      expect(result.results.some(item => item.reason === 'placed_around_current_obstacle')).toBe(false);
      const after = readCanvasSnapshot(database, 'canvas').elements;
      expect(['c1', 'c2', 'c3', 'c4'].map(id => position(after, id))).toEqual([
        { x: 0, y: 0 }, { x: 255, y: 0 }, { x: 510, y: 0 }, { x: 0, y: 160 },
      ]);
    } finally { database.close(); }
  });

  it('moves the card left in place together with the rest when an obstacle appears after the calculation', async () => {
    const database = fixture();
    try {
      const before = seedRow(database);
      const layout = await planCanvasLayout({ algorithm: 'grid', direction: 'right', requestId: 'arrange', snapshot: before }, layered);
      commitCanvasOperations({ database, actor: user, now: 2, request: { documentId: 'canvas', requestId: 'obstacle', operations: [
        { op: 'addText', content: createCanvasPlainTextDocument('后来的卡'), x: 300, y: 180, width: 215, height: 120 },
      ] } });
      const bound = bindCanvasLayout(layout, {});
      commitCanvasOperations({ database, actor: agent, now: 3, request: { documentId: 'canvas', requestId: 'arrange', operations: bound.operations, layoutGroups: bound.layoutGroups } });
      const after = readCanvasSnapshot(database, 'canvas').elements;
      const first = position(after, 'c1');
      expect(first).not.toEqual({ x: 0, y: 0 });
      // 整组平移，格子之间的相对位置不变，留在原位的第一张也跟着走。
      expect(['c2', 'c4'].map(id => position(after, id))).toEqual([
        { x: first.x + 255, y: first.y }, { x: first.x, y: first.y + 160 },
      ]);
    } finally { database.close(); }
  });
});

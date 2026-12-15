import { attachProjectCli } from './fixtures/baseCli';
import { createSemanticFieldPort } from '@plugin/backend/semanticFields';
import { commitLayout } from '../base/src/backend/features/baseDocument/editLayout';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { setTimeout as nextTurn } from 'node:timers/promises';
import {
  listWorkspaceDocumentIds,
  readWorkspaceDocumentIdentity,
} from '@plugin/backend/workspaceDocumentProjection';
import { initializeTemplate } from '../base/src/backend/features/projectTemplates/initialize';
import { rowSchema } from '../base/src/shared/features/rowWindow/messages';
/** CLI 的 read rows 默认不带每格来源。 */
const cliRowSchema = rowSchema.omit({ sources: true });
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import * as workspace from '@plugin/backend/workspaceRuntime';
import { baseProject, baseWorkspace, legacyBaseWorkspace } from './fixtures/baseProject';

async function withProjectCli(
  run: (fixture: Awaited<ReturnType<typeof cliFixture>>) => Promise<void>
) {
  const fixture = await cliFixture();
  try {
    await run(fixture);
  } finally {
    await fixture.close();
  }
}
async function cliFixture() {
  return attachProjectCli(await baseProject());
}
const receipt = z.object({
  receipts: z.tuple([z.object({ id: z.string(), revision: z.number() })]),
});
const pageSchema = z.object({
  start: z.number(),
  rows: z.array(
    z.object({
      rowId: z.string(),
      cells: z.strictObject({ price: z.number(), vendor: z.string(), stage: z.literal('open') }),
    })
  ),
  nextCursor: z.string().nullable(),
});

it.each(['select', 'status'] as const)(
  'reads %s groups in current option order, with the empty group last',
  async type => {
    const p = await attachProjectCli(await baseWorkspace());
    try {
      const table = p.tableId;
      const { columnId } = z.object({ columnId: z.string() }).parse(
        await p.command(['structure', 'column-add', table, '0', '--file', p.locator], {
          name: '编辑阶段',
          type,
          options: [{ name: '排期' }, { name: '复核' }],
        })
      );
      const shape = z.object({
        columns: z.tuple([
          z.object({ options: z.array(z.object({ id: z.string(), name: z.string() })) }),
        ]),
      });
      const [first, second] = shape.parse(await p.command(['read', 'structure', table])).columns[0]
        .options;
      await p.command(['structure', 'view-add', table, '1', '--file', p.locator], {
        id: 'grouped',
        name: '编辑进度',
        type: 'grid',
        group: { columnId },
        rowHeight: 36,
        filter: { kind: 'all', terms: [] },
        order: { hasSort: false, sorts: [] },
      });
      await p.command(
        ['write', 'batch', table, '--file', p.locator],
        [null, second.id, first.id].map(value => ({ op: 'add', cells: { [columnId]: value } }))
      );
      const read = () => p.command(['read', 'groups', table, '--view', 'grouped']);
      expect(await read()).toMatchObject({
        groups: [{ key: first.id }, { key: second.id }, { key: null }],
      });
      const options = await p.command(
        ['structure', 'column-options', table, columnId, '2', '--file', p.locator],
        [second, first]
      );
      expect(options).toMatchObject({ options: [second, first] });
      const row = await p.command(['read', 'rows', table, '--view', 'grouped']);
      for (const [revision, display] of [
        ['3', 'tag'],
        ['4', 'symbol_text'],
      ]) {
        await p.command(['structure', 'column-display', table, columnId, revision, display]);
        expect(await p.command(['read', 'structure', table])).toMatchObject({
          columns: [{ columnId, type, choiceDisplay: display, options: [second, first] }],
        });
        expect(await p.command(['read', 'rows', table, '--view', 'grouped'])).toEqual(row);
      }
      expect(
        await p.command(['structure', 'column-display', table, columnId, '3', 'tag'], undefined, 1)
      ).toMatchObject({ code: 'version_conflict' });
      expect(await read()).toMatchObject({
        groups: [{ key: second.id }, { key: first.id }, { key: null }],
      });
    } finally {
      await p.close();
    }
  }
);

it('imports 5,000 quotes from a conversation file and reads every quote through its filtered, sorted view', async () => {
  await withProjectCli(async ({ tableId, command, records, locator, send }) => {
    const updated = vi
      .spyOn(workspace, 'publishWorkspaceDocumentUpdated')
      .mockImplementation(() => {});
    const write = records.writeBatch.bind(records);
    const timing: { start: number; end: number; size: number }[] = [];
    vi.spyOn(records, 'writeBatch').mockImplementation((changes, options) => {
      const start = performance.now();
      const result = write(changes, options);
      timing.push({ start, end: performance.now(), size: changes.length });
      return result;
    });
    const structure = await command(['read', 'structure', 'workspace:/报价.base']);
    expect(structure).toMatchObject({
      tableId,
      revision: 1,
      columns: [
        { columnId: 'vendor' },
        { columnId: 'price' },
        { columnId: 'stage' },
        { columnId: 'link' },
      ],
    });
    const vendors = ['甲', '乙'];
    for (const [i, vendor] of vendors.entries()) {
      const view = {
        id: `v${i}`,
        name: vendor,
        type: 'grid',
        visibleColumns: [{ columnId: 'price' }, { columnId: 'vendor' }, { columnId: 'stage' }],
        filter: { match: 'all', conditions: [{ field: 'vendor', op: 'eq', value: vendor }] },
        order: {
          hasSort: true,
          sorts: [{ columnId: 'price', direction: i === 0 ? 'asc' : 'desc' }],
        },
        rowHeight: 36,
        group: null,
      };
      expect(
        await command(['structure', 'view-add', tableId, String(1 + i), '--file', locator], view)
      ).toMatchObject({ revision: 2 + i });
    }
    const rows = Array.from({ length: 5000 }, (_, price) => ({
      op: 'add',
      cells: { price, vendor: vendors[price % 2], stage: 'open' },
    }));
    expect(await command(['write', 'batch', tableId, '--file', locator], rows)).toEqual({
      committed: 5000,
      batches: 100,
    });
    // 没有页面订阅时 CLI 只提交记录，不能无条件广播到 Renderer。
    expect(send).not.toHaveBeenCalled();
    expect(timing).toHaveLength(100);
    for (const [i, batch] of timing.entries()) {
      expect(batch.size).toBe(50);
      if (i) expect(batch.start - timing[i - 1].end).toBeGreaterThanOrEqual(5);
    }
    const ids = new Set<string>();
    for (const [i, vendor] of vendors.entries()) {
      const values: { price: number; vendor: string; stage: string }[] = [];
      let cursor: string | null = null;
      do {
        const args = ['read', 'rows', tableId, '--view', `v${i}`, '--limit', '317'];
        if (cursor !== null) args.push('--cursor', cursor);
        const page = pageSchema.parse(await command(args));
        expect(page.start).toBe(values.length);
        expect(page.rows.length).toBeGreaterThan(0);
        for (const row of page.rows) {
          ids.add(row.rowId);
          values.push(row.cells);
        }
        cursor = page.nextCursor;
      } while (cursor !== null);
      expect(values).toEqual(
        Array.from({ length: 2500 }, (_, j) => ({
          vendor,
          stage: 'open',
          price: i === 0 ? j * 2 : 4999 - j * 2,
        }))
      );
    }
    expect(ids.size).toBe(5000);
    expect(
      await command(['structure', 'view-update', tableId, 'v0', '3', '--file', locator], {
        name: '优先报价',
        rowHeight: 56,
      })
    ).toMatchObject({ revision: 4 });
    expect(
      await command(['structure', 'view-update', tableId, 'v0', '4', '--file', locator], {
        name: '优先报价',
      })
    ).toMatchObject({ revision: 4 });
    expect(
      await command(['structure', 'view-delete', tableId, 'v1', '3'], undefined, 1)
    ).toMatchObject({ code: 'version_conflict' });
    expect(updated).toHaveBeenCalledTimes(3);
    expect(await command(['structure', 'view-delete', tableId, 'v1', '4'])).toMatchObject({
      revision: 5,
      views: [{ id: 'v0', name: '优先报价', rowHeight: 56 }],
    });
  });
}, 60000);

it('keeps stale edits and missing relation targets out of atomic batches, and reports where a split import can resume', async () => {
  await withProjectCli(async ({ tableId, otherId, records, command, locator }) => {
    await expect(
      command(['write', 'add', tableId, '--file', locator], { price: 99 }, 1, true)
    ).rejects.toMatchObject({ code: 'permission_denied' });
    const { id, revision } = receipt.parse(
      await command(['write', 'add', tableId, '--file', locator], { price: 10 })
    ).receipts[0];
    expect(
      await command(['write', 'set', tableId, id, String(revision), 'price', '20'])
    ).toMatchObject({ receipts: [{ id, revision: 2 }] });
    expect(await command(['write', 'move', tableId, id, '2', '001'])).toMatchObject({
      receipts: [{ id, revision: 2 }],
    });
    expect(await command(['read', 'row', tableId, id])).toMatchObject({
      rowId: id,
      version: 2,
      cells: { price: 20 },
      positionKey: '001',
    });
    const batch = (rows: unknown[], mode = 'auto', exitCode = 1) =>
      command(['write', 'batch', tableId, '--mode', mode, '--file', locator], rows, exitCode);
    const add = { op: 'add', cells: { price: 1 } };
    expect(
      await batch([add, { op: 'set', rowId: id, revision: 1, cells: { price: 40 } }])
    ).toMatchObject({
      ok: false,
      committed: 0,
      failedIndex: 1,
      failure: { kind: 'revision_conflict', currentRevision: 2 },
    });
    expect(records.count({ containerId: tableId }).total).toBe(1);
    expect(await command(['write', 'delete', otherId, id, '2'], undefined, 1)).toMatchObject({
      failure: { kind: 'record_unavailable' },
    });
    expect(await command(['write', 'delete', tableId, id, '2'])).toMatchObject({ committed: 1 });
    expect(await command(['read', 'row', tableId, id])).toMatchObject({
      inTrash: true,
      cells: { price: 20 },
    });
    const missing = {
      op: 'add',
      cells: { link: { kind: 'relation', targets: [{ kind: 'record', id }] } },
    };
    expect(await batch([add, missing])).toMatchObject({
      ok: false,
      committed: 0,
      failedIndex: 1,
      failure: { kind: 'target_unavailable', target: { kind: 'record', id } },
    });
    expect(
      await batch(
        Array.from({ length: 501 }, () => add),
        'atomic'
      )
    ).toMatchObject({ committed: 0, failure: { kind: 'invalid_batch_size' } });
    expect(records.count({ containerId: tableId }).total).toBe(0);
    const chunked = [...Array.from({ length: 51 }, () => add), missing];
    expect(await batch(chunked, 'chunked')).toMatchObject({
      committed: 50,
      batches: 1,
      firstUncommitted: 50,
      failedIndex: 51,
      failure: { kind: 'target_unavailable' },
    });
    expect(records.count({ containerId: tableId }).total).toBe(50);
    expect(await batch([add, add], 'auto', 0)).toMatchObject({ committed: 2, batches: 1 });
    expect(records.count({ containerId: tableId }).total).toBe(52);
    const full = Array.from({ length: 500 }, () => add);
    expect(await batch(full, 'auto', 0)).toMatchObject({ committed: 500, batches: 1 });
    expect(records.count({ containerId: tableId }).total).toBe(552);
  });
});

it('uses the same field conversion for CLI preview, confirmation and undo of true and false', async () => {
  const p = await attachProjectCli(await legacyBaseWorkspace());
  try {
    const { createHostSemanticLayer } = await import(
      'src/app-hosts/linnya/application/semantic-schema'
    );
    const tag = createHostSemanticLayer(p.db).defineTag({ name: '验收' });
    const table = 'workspace:/报价.base';
    const { columnId } = z
      .object({ columnId: z.string() })
      .parse(
        await p.command(['structure', 'column-add', table, '0', '--file', p.locator], {
          name: '完成',
          type: 'checkbox',
          tagId: tag.id,
        })
      );
    const ids: string[] = [];
    for (const value of [true, false]) {
      const added = await p.command(['write', 'add', table, '--file', p.locator], {
        [columnId]: value,
      });
      ids.push(receipt.parse(added).receipts[0].id);
    }
    const read = () =>
      Promise.all(
        ids.map(async id => {
          const response = await p.command(['read', 'row', table, id]);
          return z.object({ cells: z.record(z.string(), z.unknown()) }).parse(response).cells[
            columnId
          ];
        })
      );
    expect(await read()).toEqual([true, false]);
    const preview = await p.command(['read', 'column-preview', table, columnId, 'number']);
    expect(preview).toMatchObject({ affected: 2, cleared: 2 });
    const { changeId } = z
      .object({ changeId: z.string() })
      .parse(
        await p.command(
          ['structure', 'column-confirm', table, columnId, '1', 'number', '--file', p.locator],
          preview
        )
      );
    expect(await read()).toEqual([null, null]);
    await p.command(['structure', 'column-undo', table, '2', changeId]);
    expect(await read()).toEqual([true, false]);
  } finally {
    p.close();
  }
});

it('manages shared columns through the CLI bridge and confirms a real SQLite record conversion from a staged preview', async () => {
  const p = await attachProjectCli(await legacyBaseWorkspace());
  try {
    const { createHostSemanticLayer } = await import(
      'src/app-hosts/linnya/application/semantic-schema'
    );
    const tag = createHostSemanticLayer(p.db).defineTag({ name: '合同报价' });
    const table = 'workspace:/报价.base';
    expect(await p.command(['read', 'column-tags', table])).toContainEqual({
      id: tag.id,
      name: tag.name,
    });
    const field = z.object({ columnId: z.string(), revision: z.number() }).parse(
      await p.command(['structure', 'column-add', table, '0', '--file', p.locator], {
        name: '总额',
        type: 'text',
        tagId: tag.id,
      })
    );
    const { columnId } = field;
    const { id } = receipt.parse(
      await p.command(['write', 'add', table, '--file', p.locator], { [columnId]: '1,200' })
    ).receipts[0];
    const ref = { kind: 'record', id } as const;
    const values = async () =>
      z
        .object({ cells: z.record(z.string(), z.unknown()) })
        .parse(await p.command(['read', 'row', table, id])).cells;
    const preview = await p.command(['read', 'column-preview', table, columnId, 'number']);
    expect(preview).toMatchObject({
      affected: 1,
      cleared: 0,
      samples: [{ object: ref, from: '1,200', to: '1200' }],
    });
    const confirm = [
      'structure',
      'column-confirm',
      table,
      columnId,
      '1',
      'number',
      '--file',
      p.locator,
    ];
    const { changeId } = z
      .object({ changeId: z.string() })
      .parse(await p.command(confirm, preview));
    expect((await values())[columnId]).toBe(1200);
    expect(await p.command(confirm, preview, 1)).toMatchObject({ code: 'preview_stale' });
    await p.command(['structure', 'column-undo', table, '2', changeId]);
    expect((await values())[columnId]).toBe('1,200');
    await p.command(['structure', 'column-rename', table, columnId, '3', '报价总额']);
    const added = z.object({ columnId: z.string() }).parse(
      await p.command(['structure', 'column-add', table, '4', '--file', p.locator], {
        name: '阶段',
        type: 'status',
        options: [{ name: '待确认', category: 'todo' }],
        tagId: tag.id,
      })
    );
    await p.command(
      ['structure', 'column-options', table, added.columnId, '5', '--file', p.locator],
      [{ name: '已确认', category: 'done', color: 'green' }]
    );
    expect(await p.command(['read', 'structure', table])).toMatchObject({
      columns: [
        { label: '报价总额', type: 'text' },
        {
          type: 'status',
          options: [{ id: expect.any(String), name: '已确认', category: 'done', color: 'green' }],
        },
      ],
    });
    const removed = z
      .object({ changeId: z.string() })
      .parse(await p.command(['structure', 'column-delete', table, columnId, '6']));
    expect(await values()).not.toHaveProperty(columnId);
    await p.command(['structure', 'column-undo', table, '7', removed.changeId]);
    expect((await values())[columnId]).toBe('1,200');
  } finally {
    await p.close();
  }
});

it('patches only base roles through the CLI and reports the bindings disabled by deleting a field', async () => {
  const p = await attachProjectCli(await legacyBaseWorkspace());
  try {
    const { createHostSemanticLayer } = await import(
      'src/app-hosts/linnya/application/semantic-schema'
    );
    const { createSemanticFieldPort } = await import('@plugin/backend/semanticFields');
    const tagId = createHostSemanticLayer(p.db).defineTag({ name: '交付' }).id;
    const table = p.tableId;
    const add = async (revision: string, spec: unknown) =>
      z
        .object({ columnId: z.string() })
        .parse(
          await p.command(['structure', 'column-add', table, revision, '--file', p.locator], spec)
        ).columnId;
    const assignee = await add('0', { name: '负责人', type: 'assignee', tagId });
    const due = await add('1', { name: '截止日', type: 'date' });
    const port = createSemanticFieldPort(p.db, p.projectId, tagId);
    port.setBindings('calendar', { end: due });
    const set = (revision: string, roles: unknown, exit = 0) =>
      p.command(['structure', 'column-roles', table, revision, '--file', p.locator], roles, exit);
    await set('2', { assignee });
    expect(await set('3', { due })).toEqual({ revision: 4, roles: { assignee, due } });
    expect(await set('3', { assignee: null }, 1)).toMatchObject({ code: 'version_conflict' });
    expect(await set('4', { assignee: 'unknown' }, 1)).toMatchObject({
      code: 'field_not_available',
    });
    expect(await p.command(['read', 'column-roles', table])).toEqual({ assignee, due });
    const removed = await p.command(['structure', 'column-delete', table, assignee, '4']);
    expect(removed).toMatchObject({ removedBindings: [{ role: 'assignee', fieldId: assignee }] });
    expect(await p.command(['read', 'column-roles', table])).toEqual({ due });
    expect(port.bindings('calendar')).toEqual({ end: due });
    const { changeId } = z.object({ changeId: z.string() }).parse(removed);
    await p.command(['structure', 'column-undo', table, '5', changeId]);
    expect(await p.command(['read', 'column-roles', table])).toEqual({ due, assignee });
    expect(await set('6', { due: null })).toMatchObject({ roles: { assignee } });
    expect(port.bindings('calendar')).toEqual({ end: due });
  } finally {
    await p.close();
  }
});

it('retains per-cell authors and values across trash and versioned restore through the production ports', async () => {
  const p = await attachProjectCli(await legacyBaseWorkspace());
  try {
    const { createHostSemanticLayer } = await import(
      'src/app-hosts/linnya/application/semantic-schema'
    );
    const tagId = createHostSemanticLayer(p.db).defineTag({ name: '报价来源' }).id;
    const table = p.tableId;
    const column = async (revision: string, name: string) =>
      z.object({ columnId: z.string() }).parse(
        await p.command(['structure', 'column-add', table, revision, '--file', p.locator], {
          tagId,
          type: 'text',
          name,
        })
      ).columnId;
    const first = await column('0', '询价'),
      second = await column('1', '备注');
    const { id, revision } = receipt.parse(
      await p.command(['write', 'add', table, '--file', p.locator], { [first]: '报价单' })
    ).receipts[0];
    const runId = 'quote-review';
    const actor = {
      kind: 'run',
      runId,
      rootRunId: runId,
      parentRunId: null,
      conversationId: 'base-test',
      toolCallId: 'read-quote',
    } as const;
    const { source } = createBaseRows()(p.db, p.projectId);
    const page = () =>
      source.readWindow({
        containerId: table,
        sorts: [],
        columnIds: [first],
        window: { kind: 'range', start: 0, limit: 1 },
      });
    expect((await page()).rows[0].sources).toEqual({
      [first]: { kind: 'user', writtenAt: expect.any(Number) },
    });
    await p.command(
      ['write', 'set', table, id, String(revision), first, JSON.stringify('报价单')],
      undefined,
      0,
      false,
      actor
    );
    expect(await p.command(['read', 'row', table, id])).not.toHaveProperty('sources');
    const detail = () => p.command(['read', 'row', table, id, '--sources']);
    const sources = {
      [first]: { kind: 'run', runId, toolCallId: actor.toolCallId },
      [second]: null,
    };
    expect(await detail()).toMatchObject({ inTrash: false, version: revision, sources });
    await p.command(['write', 'delete', table, id, String(revision)]);
    expect((await page()).rows).toEqual([]);
    expect(await detail()).toMatchObject({
      inTrash: true,
      version: revision + 1,
      cells: { [first]: '报价单' },
      sources,
    });
    expect(
      await p.command(['write', 'restore', table, id, String(revision)], undefined, 1)
    ).toMatchObject({ code: 'revision_conflict' });
    expect(
      await p.command(['write', 'restore', p.otherId, id, String(revision + 1)], undefined, 1)
    ).toMatchObject({ code: 'record_unavailable' });
    await p.command(['write', 'restore', table, id, String(revision + 1)]);
    expect(rowSchema.parse((await page()).rows[0])).toMatchObject({
      rowId: id,
      inTrash: false,
      version: revision + 2,
      sources: { [first]: { kind: 'run', runId, toolCallId: actor.toolCallId } },
    });
    // 成页读默认不带每格来源，要追来源时显式打开。
    expect(await p.command(['read', 'rows', table])).toMatchObject({
      rows: [expect.not.objectContaining({ sources: expect.anything() })],
    });
    expect(await p.command(['read', 'rows', table, '--sources'])).toMatchObject({
      rows: [{ sources: { [first]: { kind: 'run', runId } } }],
    });
    await p.command(['write', 'set', table, id, String(revision + 2), first, 'null']);
    expect(await detail()).toMatchObject({
      cells: { [first]: null },
      sources: { [first]: { kind: 'user' } },
    });
  } finally {
    await p.close();
  }
});

it('round-trips a saved review query, group windows and search offsets through the project CLI', async () => {
  const p = await attachProjectCli(await legacyBaseWorkspace());
  try {
    const { createHostSemanticLayer } = await import(
      'src/app-hosts/linnya/application/semantic-schema'
    );
    const tagId = createHostSemanticLayer(p.db).defineTag({ name: '收货' }).id;
    const table = p.tableId;
    const field = z.object({ columnId: z.string() });
    const title = field.parse(
      await p.command(['structure', 'column-add', table, '0', '--file', p.locator], {
        tagId,
        type: 'text',
        name: '品名',
      })
    ).columnId;
    const amount = field.parse(
      await p.command(['structure', 'column-add', table, '1', '--file', p.locator], {
        tagId,
        type: 'number',
        name: '金额',
      })
    ).columnId;
    await p.command(
      ['write', 'batch', table, '--file', p.locator],
      [
        ['货箱', 12],
        ['货架', 12],
        ['货签', 1],
        ['样品', null],
      ].map(([label, value]) => ({ op: 'add', cells: { [title]: label, [amount]: value } }))
    );
    const filter = {
      kind: 'any',
      terms: [
        { kind: 'gt', fieldId: amount, value: 5 },
        {
          kind: 'all',
          terms: [
            { kind: 'empty', fieldId: amount },
            { kind: 'equals', fieldId: title, value: '样品' },
          ],
        },
      ],
    };
    const group = { columnId: amount };
    await p.command(['structure', 'view-add', table, '2', '--file', p.locator], {
      id: 'review',
      name: '收货复核',
      type: 'grid',
      rowHeight: 36,
      visibleColumns: [{ columnId: title }],
      order: { hasSort: false, sorts: [] },
      filter: { kind: 'all', terms: [] },
      group: null,
    });
    await p.command(['structure', 'view-update', table, 'review', '3', '--file', p.locator], {
      filter,
      group,
    });
    expect(await p.command(['read', 'view', table, 'review'])).toMatchObject({
      revision: 4,
      view: { filter, group },
    });
    expect(await p.command(['read', 'groups', table])).toMatchObject({
      groups: [
        { key: 12, count: 2 },
        { key: null, count: 1 },
      ],
    });
    expect(await p.command(['read', 'rows', table, '--group-key', 'null'])).toMatchObject({
      rows: [{ cells: { [title]: '样品' } }],
    });
    const find = [
      'read',
      'find',
      table,
      '货',
      '--field',
      title,
      '--group-key',
      '12',
      '--limit',
      '1',
    ];
    // 命中项带行 ID 和标题，Agent 不用再按行号读一遍才知道是哪一行。
    expect(await p.command(find)).toMatchObject({
      indices: [0],
      matches: [{ index: 0, rowId: expect.any(String), title: '货箱' }],
    });
    expect(await p.command(['read', 'find', table, '货', '--field', title])).toMatchObject({
      // 货签金额 1，被视图筛掉，不在命中里。
      matches: [
        { index: 0, title: '货箱' },
        { index: 1, title: '货架' },
      ],
    });
    expect(await p.command([...find, '--start', '1'])).toMatchObject({ indices: [1] });
    expect(await p.command([...find, '--start', '2'])).toMatchObject({ indices: [] });
  } finally {
    await p.close();
  }
});

it('registers work from a staged file and can sync an external status before claiming a task', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    const table = p.tableId;
    const field = (value: unknown) => z.object({ columnId: z.string() }).parse(value).columnId;
    const title = field(
      await p.command(['structure', 'column-add', table, '0', '--file', p.locator], {
        type: 'text',
        name: '标题',
      })
    );
    const status = field(
      await p.command(['structure', 'column-add', table, '1', '--file', p.locator], {
        type: 'status',
        name: '状态',
        options: [
          { name: '排期', category: 'todo' },
          { name: '编辑中', category: 'doing' },
          { name: '验收完成', category: 'done' },
        ],
      })
    );
    await p.command(['structure', 'column-roles', table, '2', '--file', p.locator], {
      status,
      instructions: title,
    });
    const registered = receipt.parse(
      await p.command(['write', 'add', table, '--file', p.locator], { [title]: '修订摘要' })
    ).receipts[0];
    const actor = {
      kind: 'run',
      runId: 'base-run',
      rootRunId: 'base-run',
      parentRunId: null,
      toolCallId: null,
      conversationId: 'base-test',
    } as const;
    const task = (argv: string[], readOnly = true) =>
      p.command(['task', ...argv], undefined, 0, readOnly, actor);
    expect(await task(['next', table])).toMatchObject({
      rowId: registered.id,
      status: 'todo',
      roles: { instructions: '修订摘要' },
    });
    const layout = z
      .object({
        columns: z.array(
          z.object({
            columnId: z.string(),
            options: z.array(z.object({ id: z.string(), category: z.string() })).optional(),
          })
        ),
      })
      .parse(await p.command(['read', 'structure', table]));
    const doing = layout.columns
      .find(c => c.columnId === status)
      ?.options?.find(o => o.category === 'doing');
    if (!doing) throw new Error('缺少进行中选项');
    expect(
      await p.command(
        ['write', 'batch', table, '--mode', 'atomic', '--file', p.locator],
        [
          { op: 'add', cells: { [title]: '外部校对', [status]: doing.id } },
          { op: 'set', rowId: registered.id, revision: 1, cells: { [status]: doing.id } },
        ]
      )
    ).toMatchObject({ committed: 2, strandedTasks: { doing: 2, review: 0 } });
    expect(await task(['mine'])).toEqual([]);
    await p.command(['write', 'set', table, registered.id, '2', status, '"排期"']);
    expect(await task(['list', table])).toHaveLength(1);
    expect(await task(['claim', table, registered.id, '3', 'claim'], false)).toMatchObject({
      action: 'claim',
      version: 5,
    });
    expect(await task(['mine'])).toMatchObject([{ rowId: registered.id, status: 'doing' }]);
  } finally {
    await p.close();
  }
});

it('reads all three gallery cover choices and restores automatic selection without changing card fields', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    const table = p.tableId;
    const { columnId } = z.object({ columnId: z.string() }).parse(
      await p.command(['structure', 'column-add', table, '0', '--file', p.locator], {
        name: '样品图',
        type: 'image',
      })
    );
    const columns = [{ columnId }];
    const read = () => p.command(['read', 'view', table, 'gallery']);
    await p.command(['structure', 'view-add', table, '1', '--file', p.locator], {
      id: 'gallery',
      name: '样品',
      type: 'gallery',
      visibleColumns: columns,
      coverColumnId: columnId,
      rowHeight: 36,
      filter: { kind: 'all', terms: [] },
      group: null,
      order: { hasSort: false, sorts: [] },
    });
    expect(await read()).toMatchObject({ revision: 2, view: { coverColumnId: columnId } });
    await p.command(['structure', 'view-update', table, 'gallery', '2', '--file', p.locator], {
      coverColumnId: null,
    });
    expect(await read()).toMatchObject({ revision: 3, view: { coverColumnId: null } });
    await p.command(['structure', 'view-update', table, 'gallery', '3', '--auto-cover']);
    const restored = z
      .object({ revision: z.number(), view: z.looseObject({}) })
      .parse(await read());
    expect(restored).toMatchObject({ revision: 4, view: { visibleColumns: columns } });
    expect(restored.view).not.toHaveProperty('coverColumnId');
    expect(
      await p.command(['structure', 'view-update', table, 'gallery', '4', '--auto-cover'])
    ).toMatchObject({ revision: 4 });
  } finally {
    await p.close();
  }
});

it('evaluates a saved due view at query time and keeps its cutoff across CLI pages', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    initializeTemplate(p.db, p.projectId, 'research');
    const runtime = createBaseRows()(p.db, p.projectId),
      records = runtime.access.records;
    const table = listWorkspaceDocumentIds(p.db, { projectId: p.projectId, nodeType: 'base' }).find(
      id => readWorkspaceDocumentIdentity(p.db, id)?.name === '信息源.base'
    );
    if (!table) throw new Error('缺少信息源');
    const layout = runtime.layoutFor(table),
      view = layout.views.find(v => v.name === '待复核的来源'),
      field = layout.columns.find(c => c.type === 'recurrence');
    if (!view || !field) throw new Error('模板应有周期视图');
    expect(layout.columns.some(c => c.type === 'checkbox')).toBe(false);
    const cell = {
      value: { kind: 'schedule', schedule: { kind: 'daily', time: '09:00' }, nextAt: null },
    } as const;
    const batch = records.writeBatch(
      ['a', 'b'].map(positionKey => ({
        kind: 'create',
        containerId: table,
        expectedRevision: 0,
        positionKey,
        cells: { [field.columnId]: cell },
      }))
    );
    if (batch.kind !== 'written') throw new Error(batch.kind);
    const value = records.read(batch.receipts[0].id)?.values[field.columnId];
    if (
      !value ||
      typeof value !== 'object' ||
      !('kind' in value) ||
      value.kind !== 'schedule' ||
      value.nextAt === null
    )
      throw new Error('缺少下次时刻');
    const read = ['read', 'rows', table, '--view', view.id, '--limit', '1'];
    const now = vi.spyOn(Date, 'now');
    try {
      now.mockReturnValue(value.nextAt - 1);
      expect(await p.command(read)).toMatchObject({ rows: [] });
      now.mockReturnValue(value.nextAt);
      const page = z
        .object({ nextCursor: z.string(), rows: z.array(cliRowSchema) })
        .parse(await p.command(read));
      expect(page.rows.map(r => r.rowId)).toEqual([batch.receipts[0].id]);
      now.mockReturnValue(value.nextAt + 1000);
      expect(await p.command([...read, '--cursor', page.nextCursor])).toMatchObject({
        rows: [{ rowId: batch.receipts[1].id }],
        nextCursor: null,
      });
    } finally {
      now.mockRestore();
    }
  } finally {
    await nextTurn(0);
    await p.close();
  }
});

it('lets an agent discover how to create a similarly named field without overriding an exact name', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    const command = ['structure', 'column-add'];
    expect(await p.command([...command, '--help'])).toContain('--allow-similar');
    const args = [...command, p.tableId, '0', '--file', p.locator];
    await p.command(args, { name: '选题状态', type: 'text' });
    const next = [...command, p.tableId, '1', '--file', p.locator];
    const similar = { name: '专题状态', type: 'text' };
    expect(await p.command(next, similar, 1)).toMatchObject({ code: 'similar_name' });
    expect(
      await p.command([...next, '--allow-similar'], { ...similar, name: '选题状态' }, 1)
    ).toMatchObject({ code: 'name_conflict' });
    expect(await p.command([...next, '--allow-similar'], similar)).toMatchObject({ revision: 2 });
  } finally {
    await p.close();
  }
});

it('writes immediately to independent title fields while older empty tables stay empty', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    expect(await p.command(['read', 'structure', p.tableId])).toMatchObject({
      columns: [],
      views: [],
    });
    const create = p.plugin.documentTypeHooks?.[0]?.createDocument;
    if (!create) throw new Error('缺少建表入口');
    const titles: string[] = [];
    for (const name of ['甲表.base', `${'印刷进度'.repeat(17)}.base`]) {
      const { documentId: id } = await create({
        context: p.context,
        projectId: p.projectId,
        parentId: null,
        name,
        content: '',
      });
      const data = z
        .object({
          columns: z.tuple([
            z.object({ columnId: z.string(), tagId: z.string(), label: z.literal('标题') }),
          ]),
          views: z.tuple([z.object({ id: z.string(), name: z.literal('表格') })]),
        })
        .parse(await p.command(['read', 'structure', id]));
      const title = data.columns[0].columnId;
      expect(
        createSemanticFieldPort(p.db, p.projectId, data.columns[0].tagId).list()
      ).toMatchObject([{ id: title, name: '标题' }]);
      titles.push(title);
      await p.command(['write', 'add', id, '--file', p.locator], { [title]: name });
      expect(await p.command(['read', 'rows', id, '--view', data.views[0].id])).toMatchObject({
        rows: [{ cells: { [title]: name } }],
      });
      const rename = z
        .object({ changeId: z.string() })
        .parse(
          await p.command([
            'structure',
            'column-rename',
            id,
            title,
            '0',
            `名称${titles.length}`,
            '--allow-similar',
          ])
        );
      expect(await p.command(['read', 'structure', id])).toMatchObject({
        columns: [{ label: `名称${titles.length}` }],
      });
      await p.command(['structure', 'column-undo', id, '1', rename.changeId]);
      expect(await p.command(['read', 'structure', id])).toMatchObject({
        columns: [{ label: '标题' }],
      });
    }
    expect(new Set(titles).size).toBe(2);
  } finally {
    await p.close();
  }
});

it('persists all three row heights and reorders complete view layouts with a revision check', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    let rev = 0;
    for (const id of ['a', 'b', 'c']) {
      await p.command(['structure', 'view-add', p.tableId, String(rev++), '--file', p.locator], {
        id,
        name: id,
        type: 'grid',
        filter: { kind: 'all', terms: [] },
        order: { hasSort: false, sorts: [] },
        group: null,
        rowHeight: 36,
      });
    }
    for (const rowHeight of [56, 88, 36]) {
      await p.command(
        ['structure', 'view-update', p.tableId, 'b', String(rev++), '--file', p.locator],
        { rowHeight }
      );
      expect(await p.command(['read', 'view', p.tableId, 'b'])).toMatchObject({
        view: { rowHeight },
      });
    }
    const reorder = (ids: string[], revision: number, code = 0) =>
      p.command(
        ['structure', 'view-reorder', p.tableId, String(revision), '--file', p.locator],
        ids,
        code
      );
    await reorder(['c', 'a', 'b'], rev++);
    for (const ids of [
      ['a', 'b'],
      ['a', 'b', 'b'],
      ['a', 'b', 'x'],
    ])
      await reorder(ids, rev, 1);
    await reorder(['b', 'a', 'c'], rev - 1, 1);
    expect(await p.command(['read', 'structure', p.tableId])).toMatchObject({
      revision: rev,
      views: [{ id: 'c' }, { id: 'a' }, { id: 'b', rowHeight: 36 }],
    });
  } finally {
    await p.close();
  }
});

it('copies ordinary, relation, asset and generated cells next to the original through the CLI bridge', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    const table = p.tableId;
    let revision = 0;
    const addColumn = async (spec: unknown) =>
      z
        .object({ columnId: z.string() })
        .parse(
          await p.command(
            ['structure', 'column-add', table, String(revision++), '--file', p.locator],
            spec
          )
        ).columnId;
    const title = await addColumn({ name: '条目', type: 'text' });
    const links = await addColumn({ name: '供应商', type: 'relation', targetTableId: p.otherId });
    const image = await addColumn({ name: '样张', type: 'image' });
    const generatedField = changeColumn(p.db, p.projectId, {
      kind: 'create',
      containerId: table,
      viewId: null,
      expectedLayoutRevision: revision++,
      name: '摘要',
      type: 'text',
      generation: { kind: 'text', template: '{{1}}', inputColumnIds: [title] },
    });
    if (!generatedField.ok) throw new Error(generatedField.message);
    const generated = generatedField.result.columnId;
    const { records } = createBaseRows()(p.db, p.projectId).access;
    const ownTag = records.readOwnedTagId(table);
    if (!ownTag) throw new Error('夹具需要容器专属标签');
    const serial = createSemanticFieldPort(p.db, p.projectId, ownTag).create({
      name: '编号', valueType: 'number', generated: 'sequence',
    });
    // 用列设置的正式保存入口把 Host 字段放进当前布局；复制通过真正的 CLI 发起。
    commitLayout(p.db, p.projectId, table, revision++, layout => ({
      layout: { ...layout, columns: [...layout.columns, {
        tagId: ownTag, columnId: serial.id, type: 'number', label: '编号', options: [],
      }] },
      result: null, changed: true,
    }));
    const target = records.write({
      kind: 'create',
      containerId: p.otherId,
      expectedRevision: 0,
      cells: {},
      positionKey: 'a',
    });
    if (target.kind !== 'written') throw new Error(target.kind);
    const asset = 'sample-print';
    p.db
      .prepare(
        "INSERT INTO assets(id,uri,storage_status,created_at) VALUES (?,'asset:sample','local',1)"
      )
      .run(asset);
    p.db
      .prepare('INSERT INTO document_asset_links(document_node_id,asset_id) VALUES (?,?)')
      .run(table, asset);
    const author = {
      kind: 'run',
      runId: 'source-run',
      rootRunId: 'source-run',
      parentRunId: null,
      conversationId: 'base-test',
      toolCallId: 'source-edit',
    } as const;
    const { id } = receipt.parse(
      await p.command(
        ['write', 'add', table, '--file', p.locator],
        {
          [title]: '春刊',
          [links]: { kind: 'relation', targets: [{ kind: 'record', id: target.receipt.id }] },
          [image]: { kind: 'assets', assetIds: [asset], selectedAssetId: asset },
        },
        0,
        false,
        author
      )
    ).receipts[0];
    const source = {
      kind: 'generation',
      inputRevision: 79,
      settingsRevision: revision,
      batchId: 'first-print',
      modelId: 'test-model',
    } as const;
    expect(
      records.write({
        kind: 'set',
        id,
        expectedRevision: 1,
        cells: { [generated]: { value: '春刊提要', source } },
      }).kind
    ).toBe('written');
    const tail = receipt.parse(
      await p.command(['write', 'add', table, '--file', p.locator], { [title]: '夏刊' })
    ).receipts[0].id;
    expect(await p.command(['write', 'duplicate', table, id, '1'], undefined, 1)).toMatchObject({
      code: 'revision_conflict',
    });
    const copy = z
      .object({ rowId: z.string(), version: z.literal(1) })
      .parse(await p.command(['write', 'duplicate', table, id, '2']));
    expect(await p.command(['read', 'rows', table])).toMatchObject({
      rows: [{ rowId: id }, { rowId: copy.rowId }, { rowId: tail }],
    });
    expect(records.read(id)?.values[serial.id]).toBe(1);
    expect(records.read(copy.rowId)?.values).toEqual({ ...records.read(id)?.values, [serial.id]: 3 });
    expect(await p.command(['read', 'row', table, copy.rowId, '--sources'])).toMatchObject({
      sources: { [generated]: source, [title]: { kind: 'user' } },
    });
    expect(records.readCellSource(id, title)).toMatchObject({ kind: 'run', runId: 'source-run' });
    await p.command(['write', 'delete', table, id, '2']);
    expect(await p.command(['write', 'duplicate', table, id, '3'], undefined, 1)).toMatchObject({
      code: 'record_unavailable',
    });
    expect(records.count({ containerId: table }).total).toBe(2);
    // 导入的历史行可共用位置键；二者之间放不下副本时仍能保留全部值。
    await p.command(
      ['write', 'batch', table, '--file', p.locator],
      [
        { op: 'move', rowId: copy.rowId, revision: 1, positionKey: 'a' },
        { op: 'move', rowId: tail, revision: 1, positionKey: 'a' },
      ]
    );
    const tied = [copy.rowId, tail].sort();
    const appended = z
      .object({ rowId: z.string() })
      .parse(await p.command(['write', 'duplicate', table, tied[0], '1']));
    expect(await p.command(['read', 'rows', table])).toMatchObject({
      rows: [{ rowId: tied[0] }, { rowId: tied[1] }, { rowId: appended.rowId }],
    });
  } finally {
    await p.close();
  }
});

it('keeps a calendar view relative across local dates and its cursor anchored to the first page', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  const now = vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 2, 4, 12).getTime());
  try {
    const table = p.tableId;
    let revision = 0;
    async function addColumn(name: string, type: string) {
      const added = z
        .object({ columnId: z.string(), revision: z.number() })
        .parse(
          await p.command(
            ['structure', 'column-add', table, String(revision), '--file', p.locator],
            { name, type }
          )
        );
      revision = added.revision;
      return added.columnId;
    }
    const date = await addColumn('复核日', 'date');
    const time = await addColumn('约访时间', 'datetime');
    const label = await addColumn('事项', 'text');
    const calendar = [
      ['上月', '02-28', 9],
      ['周日', '03-01', 9],
      ['周一', '03-02', 9],
      ['晨间', '03-04', 9],
      ['午后', '03-04', 15],
      ['次日', '03-05', 9],
      ['周末', '03-08', 18],
      ['下月', '04-01', 9],
    ] as const;
    await p.command(
      ['write', 'batch', table, '--file', p.locator],
      [
        ...calendar.map(([name, day, hour]) => ({
          op: 'add',
          cells: {
            [label]: name,
            [date]: `2026-${day}`,
            [time]: new Date(`2026-${day}T${String(hour).padStart(2, '0')}:00:00`).toISOString(),
          },
        })),
        { op: 'add', cells: { [label]: '未排期' } },
      ]
    );
    const filter = { kind: 'all', terms: [] };
    await p.command(['structure', 'view-add', table, String(revision++), '--file', p.locator], {
      id: 'schedule',
      name: '日程',
      type: 'grid',
      filter,
      order: { hasSort: false, sorts: [] },
      group: null,
      rowHeight: 36,
    });
    const patch = (filter: unknown, exitCode = 0) =>
      p.command(
        ['structure', 'view-update', table, 'schedule', String(revision), '--file', p.locator],
        { filter },
        exitCode
      );
    const read = ['read', 'rows', table, '--view', 'schedule'];
    const page = z.object({ rows: z.array(cliRowSchema), nextCursor: z.string().nullable() });
    const cases = [
      ['today', ['晨间', '午后'], ['晨间', '午后']],
      [
        'this_week',
        ['周一', '晨间', '午后', '次日', '周末'],
        ['周一', '晨间', '午后', '次日', '周末'],
      ],
      [
        'this_month',
        ['周日', '周一', '晨间', '午后', '次日', '周末'],
        ['周日', '周一', '晨间', '午后', '次日', '周末'],
      ],
      ['overdue', ['上月', '周日', '周一'], ['上月', '周日', '周一', '晨间']],
      ['next_days', ['晨间', '午后', '次日'], ['午后', '次日']],
      ['past_days', ['晨间', '午后'], ['晨间']],
    ] as const;
    for (const [period, dates, times] of cases) {
      for (const [fieldId, expected] of [
        [date, dates],
        [time, times],
      ] as const) {
        const rule = { fieldId, period, ...(period.endsWith('_days') && { days: 2 }) };
        const filter = { kind: 'all', terms: [{ kind: 'any', terms: [], relativeDates: [rule] }] };
        await patch(filter);
        revision++;
        expect(await p.command(['read', 'view', table, 'schedule'])).toMatchObject({
          view: { filter },
        });
        expect(
          page
            .parse(await p.command(read))
            .rows.map(r => r.cells[label])
            .sort()
        ).toEqual([...expected].sort());
      }
    }
    await patch({ ...filter, relativeDates: [{ fieldId: date, period: 'next_days', days: 0 }] }, 1);
    await patch({ ...filter, relativeDates: [{ fieldId: label, period: 'today' }] }, 1);
    await patch({ ...filter, relativeDates: [{ fieldId: date, period: 'today' }] });
    const first = page.parse(await p.command([...read, '--limit', '1']));
    if (!first.nextCursor) throw new Error('同一天的两项应分两页');
    now.mockReturnValue(new Date(2026, 2, 5, 12).getTime());
    const second = page.parse(await p.command([...read, '--cursor', first.nextCursor]));
    expect([...first.rows, ...second.rows].map(r => r.cells[label]).sort()).toEqual([
      '午后',
      '晨间',
    ]);
    expect(page.parse(await p.command(read)).rows.map(r => r.cells[label])).toEqual(['次日']);
    revision++;
    now.mockReturnValue(new Date(2026, 2, 7, 12).getTime());
    // 在实行夏令时的时区，这两天的正午相隔 23 小时，12:01 必须落在范围之外。
    await p.command(
      ['write', 'batch', table, '--file', p.locator],
      [0, 1].map(minute => ({
        op: 'add',
        cells: { [label]: String(minute), [time]: new Date(2026, 2, 8, 12, minute).toISOString() },
      }))
    );
    await patch({ ...filter, relativeDates: [{ fieldId: time, period: 'next_days', days: 1 }] });
    expect(page.parse(await p.command(read)).rows.map(r => r.cells[label])).toEqual(['0']);
  } finally {
    now.mockRestore();
    await p.close();
  }
});

it('lets an agent write cells by column name and option name, and reads option names back', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    const table = p.tableId;
    const created = z.object({ columnId: z.string() });
    const addColumn = async (revision: number, spec: unknown) =>
      created.parse(
        await p.command(
          ['structure', 'column-add', table, String(revision), '--file', p.locator],
          spec
        )
      ).columnId;
    const name = await addColumn(0, { name: '名称', type: 'text' });
    const stage = await addColumn(1, {
      name: '阶段',
      type: 'status',
      options: [
        { name: '待办', category: 'todo' },
        { name: '进行中', category: 'doing' },
        { name: '完成', category: 'done' },
      ],
    });
    const tags = await addColumn(2, {
      name: '标签',
      type: 'multi_select',
      options: [{ name: '科技' }, { name: '生活' }],
    });
    const structure = z
      .object({
        columns: z.array(
          z.object({
            columnId: z.string(),
            options: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
          })
        ),
      })
      .parse(await p.command(['read', 'structure', table]));
    const optionId = (columnId: string, label: string) => {
      const found = structure.columns
        .find(col => col.columnId === columnId)
        ?.options?.find(option => option.name === label);
      if (!found) throw new Error(`缺少选项 ${label}`);
      return found.id;
    };

    // 试用里的写法：键用列名、值用选项名，宿主收到的仍是字段和选项 ID。
    const written = receipt.parse(
      await p.command(
        ['write', 'batch', table, '--file', p.locator],
        [
          {
            op: 'add',
            cells: { 名称: '候鸟观察', 阶段: '进行中', 标签: ['科技', optionId(tags, '生活')] },
          },
        ]
      )
    ).receipts[0];
    const labels = { [name]: '名称', [stage]: '阶段', [tags]: '标签' };
    expect(await p.command(['read', 'rows', table])).toMatchObject({
      columnLabels: labels,
      rows: [
        {
          rowId: written.id,
          cells: {
            [name]: '候鸟观察',
            [stage]: optionId(stage, '进行中'),
            [tags]: [optionId(tags, '科技'), optionId(tags, '生活')],
          },
          presentation: { [stage]: { text: '进行中' }, [tags]: { text: '科技、生活' } },
        },
      ],
    });
    const page = z
      .object({ rows: z.tuple([z.object({ presentation: z.record(z.string(), z.unknown()) })]) })
      .parse(await p.command(['read', 'rows', table]));
    // 文字原值就是显示文字，不重复输出。
    expect(page.rows[0].presentation).not.toHaveProperty(name);

    await p.command([
      'write',
      'set',
      table,
      written.id,
      String(written.revision),
      '阶段',
      '"完成"',
    ]);
    const changed = await p.command(['write', 'set-column', table, '标签', '--file', p.locator], {
      rows: [{ rowId: written.id, expectedVersion: written.revision + 1 }],
      value: ['生活'],
    });
    expect(changed).toMatchObject([{ rowId: written.id, version: written.revision + 2 }]);
    expect(await p.command(['read', 'row', table, written.id])).toMatchObject({
      columnLabels: labels,
      cells: { [stage]: optionId(stage, '完成'), [tags]: [optionId(tags, '生活')] },
      presentation: { [stage]: { text: '完成' }, [tags]: { text: '生活' } },
    });

    // 对不上时回执列出现有列名或选项名，调用方照着改正即可，不用再读结构。
    const wrongColumn = z
      .object({ code: z.string(), message: z.string() })
      .parse(await p.command(['write', 'add', table, '--file', p.locator], { 进度: '待办' }, 1));
    expect(wrongColumn.code).toBe('invalid_cell');
    expect(wrongColumn.message).toBe(
      '这张表中没有「进度」这一列。现有的列：「名称」、「阶段」、「标签」。'
    );
    const wrongOption = z
      .object({ code: z.string(), message: z.string() })
      .parse(await p.command(['write', 'add', table, '--file', p.locator], { 阶段: '已取消' }, 1));
    expect(wrongOption.code).toBe('invalid_cell');
    expect(wrongOption.message).toContain('「待办」、「进行中」、「完成」');
    expect(await p.command(['read', 'statistics', table])).toMatchObject({ count: 1 });
  } finally {
    await p.close();
  }
});

it('names the existing column when a new column name is too similar', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    const add = (revision: string, name: string, expected = 0) =>
      p.command(
        ['structure', 'column-add', p.tableId, revision, '--file', p.locator],
        { name, type: 'text' },
        expected
      );
    await add('0', '角色甲');
    // 试用里 Agent 只看到“已有相近字段”，不知道是哪个，只能盲加 --allow-similar。
    expect(await add('1', '角色乙', 1)).toMatchObject({
      code: 'similar_name',
      message: expect.stringMatching(/：「角色甲」$/u),
    });
  } finally {
    await p.close();
  }
});

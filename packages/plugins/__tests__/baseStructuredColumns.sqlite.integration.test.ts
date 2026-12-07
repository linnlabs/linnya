import { createBaseCli } from '../base/src/cli';
import { readSmallTable } from '../base/src/backend/features/baseDocument/preview';
import assert from 'node:assert/strict';
import * as push from '@plugin/backend/pluginRendererPush';
import { expect, it, vi } from 'vitest';
import type { SemanticRecordPort } from '@plugin/backend/semanticRecords';
import { createSemanticFieldPort } from '@plugin/backend/semanticFields';
import { createHostSemanticLayer } from 'src/app-hosts/linnya/application/semantic-schema';
import { createSqliteRecordCollection, SemanticLayerError } from 'src/domains/semantic-layer';
import { readWorkspaceDocumentIdentity } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { baseWorkspace } from './fixtures/baseProject';
import { createBaseBackendPlugin } from '../base/src/backend';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import {
  changeColumn,
  previewColumnType,
} from '../base/src/backend/features/columnManagement/manageColumns';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { pasteCells } from '../base/src/backend/features/gridOperations/paste';
import type { BaseCommandReceipt } from '../base/src/shared/definitions/view';
import type { BaseColumnTypeId } from '../base/src/shared/definitions/columnTypes';

function ok<T>(result: BaseCommandReceipt<T>) {
  assert(result.ok, JSON.stringify(result));
  return result.result;
}

it('projects project-scoped references, assets, actors and computed recurrence from stored rows', async ({
  onTestFinished,
}) => {
  const notifications = vi
    .spyOn(push, 'broadcastRendererPluginMessage')
    .mockImplementation(() => {});
  onTestFinished(() => notifications.mockRestore());
  const p = await baseWorkspace();
  const { db, projectId, context } = p;
  try {
    const layer = createHostSemanticLayer(db);
    const plugin = createBaseBackendPlugin(undefined, ({ documentId, name }) => {
      const tag = layer.defineTag({ name, allowSimilar: true });
      layer.tagObject(
        { projectId, ref: { kind: 'document', id: documentId }, expectedRevision: 0 },
        [tag.id]
      );
      return tag.id;
    });
    const hook = plugin.documentTypeHooks?.[0];
    assert(hook?.createDocument && hook.duplicateDocument);
    const { documentId: table } = await hook.createDocument({
      context,
      projectId,
      name: '采购',
      parentId: null,
    });
    const { documentId: dest } = await hook.createDocument({
      context,
      projectId,
      name: '供应商名册',
      parentId: null,
    });
    const layout = () => readLayout(db, table);
    const add = (name: string, type: BaseColumnTypeId, targetTableId?: string) =>
      ok(
        changeColumn(db, projectId, {
          kind: 'create',
          containerId: table,
          expectedLayoutRevision: layout().revision,
          name,
          type,
          viewId: null,
          targetTableId,
        })
      ).columnId;
    const link = add('供应商', 'relation', dest),
      image = add('凭证', 'image'),
      owner = add('执行人', 'assignee'),
      cycle = add('复核周期', 'recurrence');
    const tag = layout().tableTagId,
      targetTag = readLayout(db, dest).tableTagId;
    assert(tag && targetTag && tag !== targetTag);
    const copy = await hook.duplicateDocument({
      context,
      projectId,
      sourceDocumentId: table,
      name: '采购副本',
      parentId: null,
    });
    assert(copy);
    const copyLayout = readLayout(db, copy.documentId);
    expect(copyLayout.tableTagId).toBeTruthy();
    expect(copyLayout.tableTagId).not.toBe(tag);
    expect(copyLayout.columns.map(c => c.columnId)).toEqual([link, image, owner, cycle]);
    expect(layout().columns[0].targetTagId).toBe(targetTag);
    const collection = createSqliteRecordCollection(db, projectId, {
      documents: { read: id => readWorkspaceDocumentIdentity(db, id) },
      acceptsRecords: type => type === 'base',
    });
    const seed = (containerId: string, tagId: string) => {
      const row = collection.create(containerId);
      layer.tagObject(
        { projectId, ref: { kind: 'record', id: row.id }, expectedRevision: row.revision },
        [tagId]
      );
      return row.id;
    };
    const from = seed(table, tag),
      to = seed(dest, targetTag);
    const ref = { kind: 'record', id: from } as const,
      target = { kind: 'record', id: to } as const;
    const fields = createSemanticFieldPort(db, projectId, tag)
      .list()
      .map(f => f.id);
    // 只组合本场景用到的真实 SQLite 操作。宿主尚未导出完整记录门面。
    const unused = (): never => {
      throw new Error('本场景未使用此记录操作');
    };
    const records: SemanticRecordPort = {
      ...collection,
      read(id) {
        const containerId = id === from ? table : dest;
        const page = collection.readWindow({
          query: { containerId, sort: { kind: 'manual' } },
          fieldIds: fields,
          limit: 8,
        });
        assert(page.kind === 'page');
        return page.rows.find(r => r.id === id) ?? null;
      },
      readTargets: (id, field) => layer.readTargets(projectId, { kind: 'record', id }, field),
      readBacklinks: target =>
        layer
          .readBacklinks(projectId, target)
          .filter(source => source.kind === 'record')
          .map(({ id, fieldId }) => ({ id, fieldId })),
      write(change) {
        assert(change.kind === 'set');
        try {
          const stored = layer.setValues(
            {
              projectId,
              ref: { kind: 'record', id: change.id },
              expectedRevision: change.expectedRevision,
            },
            Object.fromEntries(Object.entries(change.cells).map(([key, cell]) => [key, cell.value]))
          );
          return { kind: 'written', receipt: { id: change.id, revision: stored.revision } };
        } catch (error) {
          if (error instanceof SemanticLayerError && error.code === 'invalid_value')
            return { kind: 'invalid_cell', fieldId: Object.keys(change.cells)[0] };
          throw error;
        }
      },
      writeBatch(changes) {
        assert.equal(changes.length, 1);
        const result = this.write(changes[0]);
        return result.kind === 'written'
          ? { kind: 'written', receipts: [result.receipt] }
          : { kind: 'rejected', changeIndex: 0, failure: result };
      },
      readCellSource: unused,
    };
    const rowsFor = createBaseRows(() => ({ records }));
    const runtime = rowsFor(db, projectId);
    const cli = createBaseCli(rowsFor);
    async function run(argv: string[]): Promise<unknown> {
      const command = cli.prepare({
        argv,
        conversationRoot: process.cwd(),
        invocationId: 'structured-columns',
      });
      assert(command.status === 'ready');
      const result = await command.plan.execute({
        hostContext: context,
        projectId,
        signal: new AbortController().signal,
      });
      expect(result.exitCode, result.stdout).toBe(0);
      return JSON.parse(result.stdout);
    }
    const { source } = runtime;
    const write = (columnId: string, value: Parameters<typeof source.writeCell>[0]['value']) =>
      source.writeCell({
        containerId: table,
        rowId: from,
        columnId,
        value,
        expectedVersion: layer.readObject(projectId, ref).revision,
      });
    const read = async () =>
      (
        await source.readWindow({
          containerId: table,
          columnIds: fields,
          sorts: [],
          window: { kind: 'range', start: 0, limit: 1 },
        })
      ).rows[0];
    // 来源行没有目标标签，即使在同一项目也不能充当供应商。
    expect(await write(link, { kind: 'relation', targets: [ref] })).toMatchObject({ ok: false });
    const relation = { kind: 'relation', targets: [target, { kind: 'document', id: dest }] };
    await run([
      'write',
      'set',
      table,
      from,
      String(layer.readObject(projectId, ref).revision),
      link,
      JSON.stringify(relation),
    ]);
    expect(await run(['read', 'backlinks', dest, to])).toEqual({
      ok: true,
      result: [{ id: from, fieldId: link }],
    });
    expect(await run(['read', 'row', table, from])).toMatchObject({
      ok: true,
      result: { cells: { [link]: relation } },
    });
    expect(await source.readBacklinks(dest, to)).toEqual([{ id: from, fieldId: link }]);
    expect(await source.readBacklinks(dest)).toEqual([{ id: from, fieldId: link }]);
    const asset = 'purchase-scan';
    db.prepare(
      "INSERT INTO assets(id,uri,storage_status,created_at) VALUES (?,'asset:scan','local',1)"
    ).run(asset);
    const attachment = { kind: 'assets', assetIds: [asset], selectedAssetId: asset };
    expect(await write(image, attachment)).toMatchObject({ ok: false });
    db.prepare('INSERT INTO document_asset_links(document_node_id,asset_id) VALUES (?,?)').run(
      table,
      asset
    );
    ok(await write(image, attachment));
    ok(await write(owner, { kind: 'actor', actor: { kind: 'agent', id: 'default' } }));
    const daily = { kind: 'schedule', schedule: { kind: 'daily', time: '09:00' }, nextAt: null };
    const pasted = ok(
      pasteCells(db, runtime, table, [
        {
          rowId: from,
          columnId: cycle,
          expectedVersion: layer.readObject(projectId, ref).revision,
          value: daily,
        },
      ])
    );
    const before = await read();
    expect(pasted[0].value).toEqual(before.cells[cycle]);
    expect(before.cells[cycle]).toMatchObject({ nextAt: expect.any(Number) });
    expect(before.presentation).toMatchObject({
      [image]: { text: `${asset}（选定）`, sortKey: null },
      [owner]: { text: 'Agent default', sortKey: 'agent:default' },
      [cycle]: { text: expect.stringContaining('每天 09:00（下次'), sortKey: expect.any(Number) },
    });
    expect(before.cells[image]).toEqual(attachment);
    expect(
      await write(owner, { kind: 'actor', actor: { kind: 'agent', id: 'missing' } })
    ).toMatchObject({ ok: false });
    expect(
      await write(cycle, { ...daily, schedule: { kind: 'weekly', weekdays: [8], time: '09:00' } })
    ).toMatchObject({ ok: false });
    expect(
      await write(cycle, { ...daily, schedule: { kind: 'cron', expression: '*/5 * * * *' } })
    ).toMatchObject({ ok: false });
    expect(await read()).toEqual(before);
    for (const columnId of fields) {
      const preview = ok(
        previewColumnType(db, projectId, { containerId: table, columnId, type: 'text' })
      );
      expect(preview).toMatchObject({ affected: 1, cleared: 0 });
      expect(JSON.parse(preview.samples[0].to ?? 'null')).toEqual(before.cells[columnId]);
    }
    const small = () => readSmallTable(db, table, () => ({ records }));
    const beforeTrash = small();
    context.workspaceService.deleteNode(dest);
    expect(small().revisionKey).not.toBe(beforeTrash.revisionKey);
    expect(small().rows[0][0]).toContain('已移入回收站');
    const after = await read();
    expect(after.cells[link]).toEqual(before.cells[link]);
    expect(after.presentation?.[link].text).toBe(
      `记录 ${to}（已移入回收站）、文档 ${dest}（已移入回收站）`
    );
  } finally {
    p.close();
  }
});

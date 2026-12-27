import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import { z } from 'zod';
import type { JsonValue } from '@app/schemas';
import type { SemanticRecordValue } from '@plugin/backend/semanticRecords';
import { withActionActor } from 'src/domains/action-ledger';
import { dispatchRecordClaimRevocation } from 'src/app-hosts/linnya/application/semantic-records/orchestration/recordClaimRevocationEvent';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { createLinkedRow } from '../base/src/backend/features/rowWindow/createLinkedRow';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { attachProjectCli } from './fixtures/baseCli';
import { taskTable } from './fixtures/baseTaskTable';

/** 一张由脚本按「提纲」更新「交期」的表；级别、稿件等列由人填写。 */
async function updatedByScript() {
  const p = await attachProjectCli(await taskTable());
  const { command, table, records, roles, locator } = p;
  await command(['ingest', 'rule-save', table, '--file', locator], {
    name: '交期同步',
    sourceId: 'orders',
    mode: 'upsert',
    matchField: '提纲',
    writableFields: ['提纲', '交期'],
  });
  await command(['ingest', 'rule-enable', table, '交期同步']);
  let batch = 0;
  const update = (due: string) =>
    command(['ingest', 'commit', table, '交期同步', '--batch', `b${++batch}`, '--file', locator], [
      { 提纲: '秋季方案', 交期: due },
    ]);
  const { receipts } = z
    .object({ receipts: z.tuple([z.object({ id: z.string() })]) })
    .parse(await update('2027-01-10'));
  const rowId = receipts[0].id;
  const revision = (id = rowId) => {
    const row = records.read(id);
    assert(row);
    return row.revision;
  };
  const value = (columnId: string, id = rowId) => records.read(id)?.values[columnId] ?? null;
  const { source } = p.rowsFor(p.db, p.projectId, true, p.event);
  const edit = (
    columnId: string,
    expectedVersion: number,
    next: JsonValue,
    expected?: { readonly expectedValue: JsonValue }
  ) =>
    withActionActor({ kind: 'user' }, () =>
      source.writeCell({
        containerId: table,
        rowId,
        columnId,
        expectedVersion,
        value: next,
        ...expected,
      })
    );
  const setByOthers = (columnId: string, next: SemanticRecordValue, id = rowId) => {
    const written = records.write({
      kind: 'set',
      id,
      expectedRevision: revision(id),
      cells: { [columnId]: { value: next } },
    });
    assert(written.kind === 'written', JSON.stringify(written));
  };
  const [urgent, routine] =
    readLayout(p.db, table)
      .columns.find(column => column.columnId === roles.priority)
      ?.options?.map(option => option.id) ?? [];
  assert(urgent && routine);
  return { ...p, rowId, source, update, revision, value, edit, setByOthers, urgent, routine };
}

it('脚本更新了同一行别的列时，人改的格照常保存，两边的值都在', async ({ onTestFinished }) => {
  const p = await updatedByScript();
  onTestFinished(p.close);
  const { roles } = p;
  const opened = p.revision();
  await p.update('2027-01-12');
  expect(p.revision()).toBe(opened + 1);

  expect(await p.edit(roles.priority, opened, p.urgent, { expectedValue: null })).toEqual({
    ok: true,
    result: { rowId: p.rowId, columnId: roles.priority, version: opened + 2 },
  });
  expect(p.value(roles.priority)).toBe(p.urgent);
  expect(p.value(roles.due)).toBe('2027-01-12');
  // 人改的格不会被记成脚本写的，脚本写的格也仍是脚本的来源。
  expect(p.records.readCellSource(p.rowId, roles.priority)).toMatchObject({ kind: 'user' });
  expect(p.records.readCellSource(p.rowId, roles.due)).toMatchObject({ kind: 'automation' });
});

it('同一格已被别人改过、没有说明原值，或列由来源维护时，仍按原规则拒绝', async ({
  onTestFinished,
}) => {
  const p = await updatedByScript();
  onTestFinished(p.close);
  const { roles } = p;
  const opened = p.revision();
  await p.update('2027-01-12');

  // 不带原值的写入（例如命令行）只认行版本。
  expect(await p.edit(roles.priority, opened, p.urgent)).toMatchObject({
    ok: false,
    code: 'version_conflict',
  });
  expect(p.value(roles.priority)).toBeNull();

  p.setByOthers(roles.priority, p.routine);
  const latest = p.revision();
  expect(await p.edit(roles.priority, opened, p.urgent, { expectedValue: null })).toMatchObject({
    ok: false,
    code: 'version_conflict',
  });
  expect(p.value(roles.priority)).toBe(p.routine);
  expect(p.revision()).toBe(latest);

  expect(
    await p.edit(roles.due, opened, '2027-02-01', { expectedValue: '2027-01-12' })
  ).toMatchObject({ ok: false, code: 'source_column_locked' });
  expect(p.value(roles.due)).toBe('2027-01-12');
});

it('关联格按整组目标比较：别的列变了仍能新建并关联，关联本身变了则不新建', async ({
  onTestFinished,
}) => {
  const p = await updatedByScript();
  onTestFinished(p.close);
  const { roles } = p;
  const title = changeColumn(p.db, p.projectId, {
    kind: 'create',
    containerId: p.otherId,
    expectedLayoutRevision: readLayout(p.db, p.otherId).revision,
    name: '标题',
    type: 'text',
    viewId: null,
  });
  assert(title.ok, JSON.stringify(title));
  const runtime = p.rowsFor(p.db, p.projectId, true, p.event);
  const linkNew = (expectedVersion: number, name: string, expectedValue: JsonValue) =>
    createLinkedRow(runtime, {
      containerId: p.table,
      rowId: p.rowId,
      columnId: roles.outputs,
      expectedVersion,
      targetTableId: p.otherId,
      title: name,
      expectedValue,
    });
  const rowsInTarget = () => p.records.count({ containerId: p.otherId }).total;

  const opened = p.revision();
  await p.update('2027-01-12');
  const first = linkNew(opened, '初稿', null);
  assert(first.ok, JSON.stringify(first));
  const linked = {
    kind: 'relation',
    targets: [{ kind: 'record', id: first.result.targetRowId }],
  } as const;
  expect(p.value(roles.outputs)).toEqual(linked);
  expect(p.value(roles.due)).toBe('2027-01-12');

  // 关联格的原值是一组目标，也要能认出“没变”。
  const reopened = p.revision();
  await p.update('2027-01-15');
  const second = linkNew(reopened, '复核稿', JSON.parse(JSON.stringify(linked)));
  assert(second.ok, JSON.stringify(second));
  expect(rowsInTarget()).toBe(2);

  // 仍拿第一次的关联当原值：关联已经多了一条，不能再新建。
  expect(linkNew(reopened, '定稿', JSON.parse(JSON.stringify(linked)))).toMatchObject({
    ok: false,
    code: 'revision_conflict',
  });
  expect(rowsInTarget()).toBe(2);
});

it('结束领取仍以用户确认时看到的行版本为准，之后任何改动都要重新确认', async ({
  onTestFinished,
}) => {
  const p = await updatedByScript();
  onTestFinished(p.close);
  const { roles, table } = p;
  const note = changeColumn(p.db, p.projectId, {
    kind: 'create',
    containerId: table,
    expectedLayoutRevision: readLayout(p.db, table).revision,
    name: '备注',
    type: 'text',
    viewId: null,
  });
  assert(note.ok, JSON.stringify(note));
  p.setByOthers(roles.status, p.todo);
  expect(
    await p.cli(['task', 'claim', table, p.rowId, String(p.revision()), 'take'])
  ).toMatchObject({ ok: true });
  const confirmed = p.revision();
  const finish = (version: number) =>
    withActionActor({ kind: 'user' }, () =>
      dispatchRecordClaimRevocation(
        p.event,
        { projectId: p.projectId, id: p.rowId, expectedRevision: version },
        new AbortController().signal,
        () =>
          p.source.writeCell({
            containerId: table,
            rowId: p.rowId,
            columnId: roles.status,
            expectedVersion: version,
            value: p.done,
            expectedValue: p.doing,
          })
      )
    );

  // 领取期间普通列仍可更新；确认框弹出之后的这次更新，用户没有看到。
  p.setByOthers(note.result.columnId, '供应商改了口径');
  expect(await finish(confirmed)).toMatchObject({ ok: false });
  expect(p.value(roles.status)).toBe(p.doing);
  expect(p.records.read(p.rowId)?.claimedByConversationId).toBe('editor');

  expect(await finish(p.revision())).toMatchObject({ ok: true });
  expect(p.value(roles.status)).toBe(p.done);
  expect(p.records.read(p.rowId)?.claimedByConversationId).toBeNull();
});

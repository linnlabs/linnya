import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { duplicateWorkspaceDocument } from 'src/features/workspace/document-lifecycle/orchestration/duplicateWorkspaceDocument';
import { createWorkspaceDocumentLifecycleProviderResolver } from 'src/app-hosts/linnya/adapters/document-lifecycle/createWorkspaceDocumentLifecycleProviderResolver';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { writeRowBatch } from '../base/src/backend/features/recordWrites/batch';
import { setColumnValues } from '../base/src/backend/features/gridOperations/setColumnValues';
import { importCsv, previewCsv } from '../base/src/backend/features/csv/importView';
import { gridTaskProjection } from '../base/src/backend/features/tasks/gridProjection';
import { duplicateRow } from '../base/src/backend/features/gridOperations/duplicateRow';
import { createLinkedRow } from '../base/src/backend/features/rowWindow/createLinkedRow';
import { readManagementWindow } from '../base/src/backend/features/projectManagement/taskWindow';
import { readBaseBacklinks } from '../base/src/backend/features/rowWindow/backlinks';
import { describeAgentRules } from '../base/src/shared/features/agentAccess/columnAccess';
import type { BaseColumnMutation } from '../base/src/shared/definitions/columnOperations';
import type { BaseCommandReceipt } from '../base/src/shared/definitions/view';
import { taskTable } from './fixtures/baseTaskTable';

function ok<T>(result: BaseCommandReceipt<T>) {
  assert(result.ok, JSON.stringify(result));
  return result.result;
}
type Fixture = Awaited<ReturnType<typeof taskTable>>;
type WithoutRevision<T> = T extends unknown ? Omit<T, 'expectedLayoutRevision'> : never;
/** 界面上的人改列：和界面走同一个后端入口，版本取当前的。 */
function human(p: Fixture, table: string, request: WithoutRevision<BaseColumnMutation>) {
  const mutation: BaseColumnMutation = {
    ...request,
    expectedLayoutRevision: readLayout(p.db, table).revision,
  };
  return changeColumn(p.db, p.projectId, mutation);
}
const rowState = z.object({ result: z.object({ cells: z.record(z.string(), z.unknown()) }).passthrough() });
const revisionOf = (p: Fixture, id: string) => String(p.records.read(id)?.revision);

// 列权限对所有表的所有 Agent 写入入口生效；人的操作不受影响。
it('keeps an agent out of a column a person locked on a plain table across every write entry', async ({
  onTestFinished,
}) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const plain = p.otherId;
  const add = (name: string, type: 'text' | 'number') =>
    ok(
      changeColumn(p.db, p.projectId, {
        kind: 'create',
        containerId: plain,
        viewId: null,
        expectedLayoutRevision: readLayout(p.db, plain).revision,
        name,
        type,
      })
    ).columnId;
  const price = add('报价', 'number'),
    memo = add('备注', 'text');
  const runtime = p.rowsFor(p.db, p.projectId);
  const agent = { db: p.db, project: p.projectId, conversationId: 'editor' };
  const created = await writeRowBatch(runtime, plain, [{ op: 'add', cells: { [price]: 10, [memo]: '初稿' } }], 'atomic', undefined, agent);
  assert(created.ok && created.result.receipts);
  const row = created.result.receipts[0].id;
  ok(human(p, plain, { kind: 'agentAccess', containerId: plain, columnId: price, agentEditable: false }));
  // 结构读取先告诉 Agent 哪些列不能写，不用靠报错去试。
  expect(await p.cli(['read', 'structure', plain])).toMatchObject({
    result: { agentLockedColumns: [{ columnId: price, label: '报价', reason: 'setting' }] },
  });
  const refused = { ok: false, code: 'agent_edit_disabled', message: expect.stringContaining('列“报价”不允许 Agent 编辑') };
  // 单格。
  expect(await p.cli(['write', 'set', plain, row, revisionOf(p, row), price, '12'])).toMatchObject({
    ...refused,
    failure: { fieldId: price },
  });
  expect(await p.cli(['write', 'set', plain, row, revisionOf(p, row), memo, '"复核"'])).toMatchObject({ ok: true });
  // 批量新建：这一列留空可以，填了就整批拒绝。
  expect(
    await writeRowBatch(runtime, plain, [{ op: 'add', cells: { [memo]: '新行' } }], 'atomic', undefined, agent)
  ).toMatchObject({ ok: true });
  expect(
    await writeRowBatch(runtime, plain, [{ op: 'add', cells: { [price]: 5 } }], 'atomic', undefined, agent)
  ).toMatchObject(refused);
  // 整列设值。
  expect(
    await setColumnValues(runtime, { containerId: plain, columnId: price, rows: [{ rowId: row, expectedVersion: p.records.read(row)?.revision ?? 0 }], value: 7 }, { kind: 'cli', conversationId: 'editor' })
  ).toMatchObject(refused);
  // CSV 预检和导入用同一个检查，并指明行和列。
  const text = ['备注,报价', '导入一,', '导入二,9'].join('\n');
  expect(previewCsv(p.db, p.projectId, runtime, plain, text, {}, agent)).toMatchObject({
    issues: [{ row: 3, column: '报价', reason: expect.stringContaining('不允许 Agent 编辑') }],
  });
  expect(previewCsv(p.db, p.projectId, runtime, plain, text)).toMatchObject({ invalidCells: 0 });
  expect(
    await importCsv(
      p.db,
      p.projectId,
      runtime,
      { containerId: plain, createColumns: [], expectedRevision: readLayout(p.db, plain).revision, text, key: 'csv' },
      undefined,
      agent
    )
  ).toMatchObject({ ok: false, committed: 0, failedRow: 3 });
  // 复制行：不允许的列不带过去，其余照抄。
  const copied = z
    .object({ result: z.object({ rowId: z.string() }) })
    .parse(await p.cli(['write', 'duplicate', plain, row, revisionOf(p, row)]));
  expect(p.records.read(copied.result.rowId)?.values).toMatchObject({ [memo]: '复核' });
  expect(p.records.read(copied.result.rowId)?.values[price]).toBeUndefined();
  // 改名、改格式、删除、撤回都算改这一列，同样挡下；复制列不受限。
  const layoutRevision = () => String(readLayout(p.db, plain).revision);
  expect(await p.cli(['structure', 'column-rename', plain, price, layoutRevision(), '单价'])).toMatchObject(refused);
  expect(await p.cli(['structure', 'column-delete', plain, price, layoutRevision()])).toMatchObject(refused);
  const renamed = ok(human(p, plain, { kind: 'rename', containerId: plain, columnId: price, name: '单价' }));
  assert(renamed.changeId);
  expect(await p.cli(['structure', 'column-undo', plain, layoutRevision(), renamed.changeId])).toMatchObject({
    code: 'agent_edit_disabled',
  });
  // 列权限只能人在界面里改：命令行放权返回 user_interface_required。
  expect(await p.cli(['structure', 'column-access', plain, price, layoutRevision(), 'allow'])).toMatchObject({
    ok: false,
    code: 'user_interface_required',
  });
  // 人照常写，放开后 Agent 也能写。
  expect(
    await setColumnValues(runtime, { containerId: plain, columnId: price, rows: [{ rowId: row, expectedVersion: p.records.read(row)?.revision ?? 0 }], value: 8 }, { kind: 'renderer' })
  ).toMatchObject({ ok: true });
  ok(human(p, plain, { kind: 'agentAccess', containerId: plain, columnId: price, agentEditable: true }));
  expect(readLayout(p.db, plain).columns.find(c => c.columnId === price)).not.toHaveProperty('agentEditable');
  expect(await p.cli(['write', 'set', plain, row, revisionOf(p, row), price, '12'])).toMatchObject({ ok: true });
});

// 关联新建同时写两张表：目标表的标题列和来源行的关系列都受列权限约束。
it('applies column locks to both tables when an agent creates a linked row', async ({ onTestFinished }) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const row = p.seed({ [p.roles.status]: p.todo, [p.roles.instructions]: '第一章' });
  ok(human(p, p.table, { kind: 'agentAccess', containerId: p.table, columnId: p.roles.prerequisites, agentEditable: false }));
  expect(
    await p.cli(['write', 'link-new', p.table, row, revisionOf(p, row), p.roles.prerequisites, p.table, '序章'])
  ).toMatchObject({ ok: false, code: 'agent_edit_disabled' });
  // 失败不留半截：目标表里没有新建“序章”。
  expect(JSON.stringify(await p.cli(['read', 'find', p.table, '序章']))).not.toContain('"rowId"');
});

// 规则 1 和 2 在任务表上的整条链：登记落到等人分诊，分诊后才能领，领着时别人只能补说明。
it('registers into triage, lets an agent triage within a category, and only lets triaged rows be claimed', async ({
  onTestFinished,
}) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const status = p.roles.status;
  const options = readLayout(p.db, p.table).columns.find(c => c.columnId === status)?.options ?? [];
  // 人给状态列加一个“待分诊”（待办类别），排在“排队”前面并标为不可领取。
  ok(
    human(p, p.table, {
      kind: 'options',
      containerId: p.table,
      columnId: status,
      options: [{ name: '待分诊', category: 'triage' }, ...options],
    })
  );
  const triage = readLayout(p.db, p.table).columns.find(c => c.columnId === status)?.options?.[0].id;
  assert(triage);
  expect(p.layout().columns.find(c=>c.columnId===status)?.unclaimableOptionIds).toEqual([triage]);
  expect(human(p,p.table,{kind:'options',containerId:p.table,columnId:p.roles.priority,options:[{name:'待分诊',category:'triage'}]})).toMatchObject({ok:false,code:'invalid_definition'});
  const runtime = p.rowsFor(p.db, p.projectId);
  const agent = { db: p.db, project: p.projectId, conversationId: 'editor' };
  const registered = await writeRowBatch(runtime, p.table, [{ op: 'add', cells: { [p.roles.instructions]: '第二章' } }], 'atomic', undefined, agent);
  assert(registered.ok && registered.result.receipts);
  const row = registered.result.receipts[0].id;
  // 不写状态时落到第一个不可领取的选项。
  expect(p.records.read(row)?.values[status]).toBe(triage);
  // 不是没活：next 说清这条还在等人分诊，指名领取返回明确的失败码。
  expect(await p.cli(['task', 'next', p.table])).toMatchObject({
    result: { task: null, reason: expect.stringContaining('1 条待分诊'), blocked: { not_claimable: { count: 1 } } },
  });
  expect(await p.cli(['task', 'claim', p.table, row, revisionOf(p, row), 'early'])).toMatchObject({
    code: 'not_claimable',
    message: expect.stringContaining('“待分诊”属于待分诊类别'),
  });
  // 同步外部进度只改状态，不会替人领取。
  expect(await p.cli(['write', 'set', p.table, row, revisionOf(p, row), status, JSON.stringify(p.doing)])).toMatchObject({
    ok: true, result: { strandedTasks: { doing: 1, review: 0 } },
  });
  expect(p.records.read(row)?.claimedByConversationId).toBeNull();
  expect(await p.cli(['write', 'set', p.table, row, revisionOf(p, row), status, JSON.stringify(p.todo)])).toMatchObject({
    ok: true,
  });
  // 允许编辑时登记可以直接选可领取的选项。
  expect(
    await writeRowBatch(runtime, p.table, [{ op: 'add', cells: { [p.roles.instructions]: '第三章', [status]: p.todo } }], 'atomic', undefined, agent)
  ).toMatchObject({ ok: true });
  // 人关掉状态列的权限后：分诊、登记时选状态都要人来，登记照样落到“待分诊”。
  ok(human(p, p.table, { kind: 'agentAccess', containerId: p.table, columnId: status, agentEditable: false }));
  expect(await p.cli(['write', 'set', p.table, row, revisionOf(p, row), status, JSON.stringify(triage)])).toMatchObject({
    code: 'agent_edit_disabled',
  });
  expect(
    await writeRowBatch(runtime, p.table, [{ op: 'add', cells: { [p.roles.instructions]: '第四章', [status]: p.todo } }], 'atomic', undefined, agent)
  ).toMatchObject({ ok: false, code: 'agent_edit_disabled' });
  const fourth = await writeRowBatch(runtime, p.table, [{ op: 'add', cells: { [p.roles.instructions]: '第四章' } }], 'atomic', undefined, agent);
  assert(fourth.ok && fourth.result.receipts);
  expect(p.records.read(fourth.result.receipts[0].id)?.values[status]).toBe(triage);
  // 不可领取标记算状态列的设置，状态列锁住时 Agent 也不能改它。
  expect(
    await p.cli(['structure', 'column-rename', p.table, status, String(readLayout(p.db, p.table).revision),'新状态'])
  ).toMatchObject({ code: 'agent_edit_disabled' });
  // 分好的那条可以领。
  expect(await p.cli(['task', 'claim', p.table, row, revisionOf(p, row), 'go'])).toMatchObject({ ok: true });
  // 别的对话：状态等角色不能写，说明可以补，没有角色的列（这里没有）同理。
  expect(
    await p.cli(['write', 'set', p.table, row, revisionOf(p, row), p.roles.instructions, '"再加一节"'], 'other')
  ).toMatchObject({ ok: true });
  expect(
    await p.cli(['write', 'set', p.table, row, revisionOf(p, row), p.roles.due, '"2026-12-30"'], 'other')
  ).toMatchObject({ code: 'already_claimed', failure: { fieldId: p.roles.due } });
  // 选项改到别的类别后标记失效：登记退回到待办第一个选项。
  const current = readLayout(p.db, p.table).columns.find(c => c.columnId === status)?.options ?? [];
  ok(
    human(p, p.table, {
      kind: 'options',
      containerId: p.table,
      columnId: status,
      options: current.map(o => (o.id === triage ? { ...o, category: 'canceled' } : o)),
    })
  );
  ok(human(p, p.table, { kind: 'agentAccess', containerId: p.table, columnId: status, agentEditable: true }));
  const fifth = await writeRowBatch(runtime, p.table, [{ op: 'add', cells: { [p.roles.instructions]: '第五章' } }], 'atomic', undefined, agent);
  assert(fifth.ok && fifth.result.receipts);
  expect(p.records.read(fifth.result.receipts[0].id)?.values[status]).toBe(p.todo);
});

// 人通过或退回时与状态一起写入验收结论，重新交付时清空。
it('records acceptance by stable option ID and clears the verdict on resubmission', async ({onTestFinished})=>{
  const p = await taskTable();
  onTestFinished(p.close);
  const {id:gate, passedId:passed, rejectedId:rejected} = p.acceptance('用户验收');
  const edit = {kind:'options',containerId:p.table,columnId:gate} as const;
  expect(human(p,p.table,{...edit,options:[{id:passed,name:'过'}]})).toMatchObject({code:'fixed_acceptance_options'});
  ok(human(p,p.table,{...edit,options:[{id:rejected,name:'重写',color:'blue'},{id:passed,name:'可发布',color:'orange'}]}));
  expect(
    human(p, p.table, { kind: 'agentAccess', containerId: p.table, columnId: gate, agentEditable: true })
  ).toMatchObject({ ok: false, code: 'invalid_definition' });
  expect(describeAgentRules(readLayout(p.db, p.table))).toMatchObject({
    agentLockedColumns: [{ columnId: gate, reason: 'acceptance' }],
  });
  const row = p.seed({ [p.roles.status]: p.todo, [p.roles.instructions]: '第六章' });
  expect(await p.cli(['write', 'set', p.table, row, revisionOf(p, row), gate, JSON.stringify(passed)])).toMatchObject({
    code: 'agent_edit_disabled',
    message: expect.stringContaining('验收列'),
  });
  const claim = async (key: string) =>
    expect(await p.cli(['task', 'claim', p.table, row, revisionOf(p, row), key])).toMatchObject({ ok: true });
  const submit = async (key: string, note: string) =>
    expect(await p.cli(['task', 'submit', p.table, row, revisionOf(p, row), key, note])).toMatchObject({ ok: true });
  // 用户手动写过的通过结论在退回时更新。
  const markPassed = () => {
    const current = p.records.read(row);
    assert(current);
    assert(
      p.records.write({ kind: 'set', id: row, expectedRevision: current.revision, cells: { [gate]: { value: passed } } }).kind ===
        'written'
    );
  };
  await claim('c1');
  await submit('s1', '初稿交付');
  markPassed();
  expect(p.ui({ table: p.table, rowId: row, revision: p.records.read(row)?.revision, key: 'r1', action: 'return', note: '第二节重写' })).toMatchObject({ ok: true });
  expect(p.records.read(row)?.values[gate]).toBe(rejected);
  await claim('c2');
  await submit('s2', '已重写');
  expect(p.records.read(row)?.values[gate]).toBeUndefined();
  // 不留话也一步通过；留话时和状态、门同一次提交，来源记为人。
  const version = p.records.read(row)?.revision;
  const approve = { table: p.table, rowId: row, revision: version, key: 'a1', action: 'approve', note: '读过，可以发' };
  expect(p.ui(approve)).toMatchObject({ ok: true });
  expect(p.records.read(row)?.values).toMatchObject({ [p.roles.status]: p.done, [gate]: passed });
  expect(p.records.read(row)?.revision).toBe((version ?? 0) + 1);
  expect(p.records.readCellSource(row, gate)).toMatchObject({ kind: 'user' });
  // 重送同一请求不再写一次；同一个键换内容是冲突。
  expect(p.ui(approve)).toMatchObject({ ok: true, result: { version: (version ?? 0) + 1 } });
  expect(p.records.read(row)?.revision).toBe((version ?? 0) + 1);
  expect(p.ui({ ...approve, note: '改主意了' })).toMatchObject({ ok: false, code: 'idempotency_conflict' });
  // 通过时留的话在审核记录、命令行读行里都读得到。
  expect(p.ui({ action: 'notes', table: p.table, rowId: row })).toMatchObject({
    result: [
      { kind: 'approve', note: '读过，可以发', authorKind: 'user', authorLabel: null },
      { kind: 'submit', note: '已重写' },
      { kind: 'return', note: '第二节重写', authorKind: 'user', authorLabel: null },
      { kind: 'submit', note: '初稿交付' },
    ],
  });
  expect(rowState.parse(await p.cli(['read', 'row', p.table, row])).result).toMatchObject({
    taskNotes: [{ kind: 'approve', note: '读过，可以发', authorLabel: '用户' }, { kind: 'submit' }, { kind: 'return' }, { kind: 'submit' }],
  });
  expect(p.db.prepare('SELECT author_label FROM base_task_reviews WHERE row_id=?').all(row))
    .toEqual([{ author_label: null }, { author_label: null }]);
  expect(p.db.prepare(`SELECT receipt_json FROM base_task_handoffs WHERE row_id=? AND receipt_json LIKE '%用户%'`).all(row)).toEqual([]);
  // 不留话的通过：一步完成，不产生空记录。
  const second = p.seed({ [p.roles.status]: p.review });
  expect(p.ui({ table: p.table, rowId: second, revision: p.records.read(second)?.revision, key: 'a2', action: 'approve' })).toMatchObject({
    ok: true,
  });
  expect(p.records.read(second)?.values[gate]).toBe(passed);
  expect(p.ui({ action: 'notes', table: p.table, rowId: second })).toMatchObject({ result: [] });
});

// 副本换用独立的字段身份和本表标签，选项 ID 保持不变。
it('keeps acceptance, triage and self references independent on a copied table', async ({onTestFinished})=>{
  const p = await taskTable();
  onTestFinished(p.close);
  const {id:gate,passedId,rejectedId}=p.acceptance('已验收');
  const statusOptions = p.layout().columns.find(c=>c.columnId===p.roles.status)?.options ?? [];
  ok(human(p,p.table,{kind:'options',containerId:p.table,columnId:p.roles.status,options:statusOptions.map(o=>o.id===p.todo ? {...o, category:'triage'}:o)}));
  ok(human(p, p.table, { kind: 'agentAccess', containerId: p.table, columnId: p.roles.due, agentEditable: false }));
  const { nodeId: copy } = await duplicateWorkspaceDocument({
    workspace: p.context.workspaceService,
    resolveProvider: createWorkspaceDocumentLifecycleProviderResolver({ db: p.db, ...p.context }),
    nodeId: p.table,
  });
  const copied = readLayout(p.db, copy);
  const label = (name: string) => copied.columns.find(c => c.label === name);
  const copiedGate = label('已验收'),
    copiedStatus = label('交付环节'),
    copiedDue = label('交期');
  assert(copiedGate && copiedStatus && copiedDue);
  expect(copiedGate.columnId).not.toBe(gate);
  // 字段 ID 换新，选项 ID 不变。
  expect(copiedGate.acceptance).toEqual({passedId,rejectedId});
  expect(copied.columns.find(c=>c.taskRole==='prerequisites')?.targetTagId).toBe(copied.tableTagId);
  expect(copied.tableTagId).not.toBe(p.layout().tableTagId);
  expect(copiedStatus.unclaimableOptionIds).toEqual([p.todo]);
  expect(copiedDue.agentEditable).toBe(false);
  expect(describeAgentRules(copied).agentLockedColumns.map(c => c.columnId).sort()).toEqual(
    [copiedGate.columnId, copiedDue.columnId].sort()
  );
  // 从原表删除验收列后，仍可通过任务，副本不受影响。
  ok(human(p, p.table, { kind: 'remove', containerId: p.table, columnId: gate }));
  expect(p.layout().columns.some(c=>c.taskRole==='acceptance')).toBe(false);
  const row = p.seed({ [p.roles.status]: p.review });
  expect(p.ui({ table: p.table, rowId: row, revision: p.records.read(row)?.revision, key: 'a', action: 'approve' })).toMatchObject({
    ok: true,
  });
  // 删掉标记的选项：标记失效，不影响别的选项；副本不受原表删除影响。
  const options = readLayout(p.db, p.table).columns.find(c => c.columnId === p.roles.status)?.options ?? [];
  ok(
    human(p, p.table, {
      kind: 'options',
      containerId: p.table,
      columnId: p.roles.status,
      options: [{ name: '新排队', category: 'todo' }, ...options.filter(o => o.id !== p.todo)],
    })
  );
  const fresh = p.seed({ [p.roles.status]: readLayout(p.db, p.table).columns.find(c => c.columnId === p.roles.status)?.options?.[0].id ?? '' });
  expect(await p.cli(['task', 'claim', p.table, fresh, revisionOf(p, fresh), 'k'])).toMatchObject({ ok: true });
  expect(readLayout(p.db,copy).columns.find(c=>c.taskRole==='acceptance')?.acceptance).toEqual({passedId,rejectedId});
});

// 待分诊排在最前时，复制行、关联新建和回到待办都要跳过它，Agent 登记仍落到待分诊。
it('uses the first claimable todo option for copied, linked and restored tasks while agent registration stays in triage', async ({
  onTestFinished,
}) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const status = p.roles.status;
  const original = p.layout().columns.find(c => c.columnId === status)?.options ?? [];
  ok(
    human(p, p.table, {
      kind: 'options',
      containerId: p.table,
      columnId: status,
      options: [
        { name: '待分诊', category: 'triage' },
        { name: '可开工', category: 'todo' },
        ...original,
      ],
    })
  );
  const options = p.layout().columns.find(c => c.columnId === status)?.options ?? [];
  const triage = options.find(o => o.name === '待分诊')?.id;
  const ready = options.find(o => o.name === '可开工')?.id;
  assert(triage && ready && p.todo);
  const runtime = p.rowsFor(p.db, p.projectId);
  const source = p.seed({ [status]: ready, [p.roles.instructions]: '原任务' });
  const sourceRevision = p.records.read(source)?.revision;
  assert(sourceRevision !== undefined);

  // 人复制行：取第一个可领取的待办，而不是排在最前的待分诊。
  const copied = duplicateRow(runtime, {
    containerId: p.table,
    rowId: source,
    expectedVersion: sourceRevision,
  });
  assert(copied.ok, JSON.stringify(copied));
  expect(p.records.read(copied.result.rowId)?.values[status]).toBe(ready);

  // 人从关联列新建：目标表的任务同样从第一个可领取的待办开始。
  const linked = createLinkedRow(runtime, {
    containerId: p.table,
    rowId: source,
    expectedVersion: sourceRevision,
    columnId: p.roles.prerequisites,
    targetTableId: p.table,
    title: '关联任务',
  });
  assert(linked.ok, JSON.stringify(linked));
  expect(p.records.read(linked.result.targetRowId)?.values[status]).toBe(ready);

  // Agent 复制仍按登记规则落到待分诊。
  const sourceAfterLink = p.records.read(source)?.revision;
  assert(sourceAfterLink !== undefined);
  const agentCopy = await p.cli(['write', 'duplicate', p.table, source, String(sourceAfterLink)]);
  expect(agentCopy.ok).toBe(true);
  const agentCopyId = z.object({ rowId: z.string() }).parse(agentCopy.result).rowId;
  expect(p.records.read(agentCopyId)?.values[status]).toBe(triage);

  // 领取前的选项被删掉后，释放和退回退到第一个可领取的待办；无人领取的进行中移回待办也一样。
  const releasing = p.seed({ [status]: ready });
  const returning = p.seed({ [status]: ready });
  expect(await p.cli(['task', 'claim', p.table, releasing, '1', 'claim-release'])).toMatchObject({ ok: true });
  expect(await p.cli(['task', 'claim', p.table, returning, '1', 'claim-return'])).toMatchObject({ ok: true });
  expect(
    await p.cli(['task', 'submit', p.table, returning, '3', 'submit-return', '初稿'])
  ).toMatchObject({ ok: true });
  const withoutReady = p
    .layout()
    .columns.find(c => c.columnId === status)
    ?.options?.filter(o => o.id !== ready);
  assert(withoutReady);
  ok(
    human(p, p.table, {
      kind: 'options',
      containerId: p.table,
      columnId: status,
      options: withoutReady.map(o => (o.id === triage ? { ...o, category: 'triage' } : o)),
    })
  );
  expect(
    await p.cli([
      'task',
      'release',
      p.table,
      releasing,
      String(p.records.read(releasing)?.revision),
      'release-fallback',
    ])
  ).toMatchObject({ ok: true });
  expect(p.records.read(releasing)?.values[status]).toBe(p.todo);
  expect(
    p.ui({
      action: 'return',
      table: p.table,
      rowId: returning,
      revision: p.records.read(returning)?.revision,
      key: 'return-fallback',
      note: '补充材料',
    })
  ).toMatchObject({ ok: true });
  expect(p.records.read(returning)?.values[status]).toBe(p.todo);
  const stranded = p.seed({ [status]: p.doing });
  expect(
    p.ui({
      action: 'reclaim',
      table: p.table,
      rowId: stranded,
      revision: p.records.read(stranded)?.revision,
      key: 'reclaim-fallback',
    })
  ).toMatchObject({ ok: true });
  expect(p.records.read(stranded)?.values[status]).toBe(p.todo);
});

// 项目管理页会标记缺少领取或交付的行，用户可以移回待办或退回。
it('lists stranded rows one by one and lets a person put them back or return them', async ({ onTestFinished }) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const unclaimed = p.seed({ [p.roles.status]: p.doing, [p.roles.instructions]: '历史进行中' }),
    undelivered = p.seed({ [p.roles.status]: p.review, [p.roles.instructions]: '历史待审核' }),
    normal = p.seed({ [p.roles.status]: p.todo, [p.roles.instructions]: '正常待办' });
  const read = () => readManagementWindow(p.db, p.projectId, p.records, 'all', 0, 50);
  const flag = (id: string) => read().rows.find(r => r.rowId === id)?.stranded;
  expect([flag(unclaimed), flag(undelivered), flag(normal)]).toEqual(['unclaimed', 'undelivered', null]);
  // 待审核的等人看，列进“我的待处理任务”；没有执行者的进行中任务该由 Agent 核实，只标记不列。
  const waiting = () => readManagementWindow(p.db, p.projectId, p.records, 'waiting', 0, 50);
  expect(waiting().rows.map(r => r.rowId)).toEqual([undelivered]);
  expect(waiting().total).toBe(1);
  // 命令行的 task waiting 与项目窗口用同一条规则。
  const listed = z
    .object({ result: z.array(z.object({ rowId: z.string() }).passthrough()) })
    .parse(await p.cli(['task', 'waiting']));
  expect(listed.result.map(row => row.rowId)).toEqual([undelivered]);
  expect(p.ui({ table: p.table, rowId: unclaimed, revision: p.records.read(unclaimed)?.revision, key: 'back', action: 'reclaim' })).toMatchObject({
    ok: true,
  });
  expect(p.ui({ table: p.table, rowId: undelivered, revision: p.records.read(undelivered)?.revision, key: 'ret', action: 'return', note: '补一份交付说明' })).toMatchObject({
    ok: true,
  });
  expect(p.records.read(unclaimed)?.values[p.roles.status]).toBe(p.todo);
  expect(p.records.read(undelivered)?.values[p.roles.status]).toBe(p.todo);
  expect([flag(unclaimed), flag(undelivered)]).toEqual([null, null]);
  expect(waiting().total).toBe(0);
});

// 负责人是用户时由用户自己执行，外部执行者在自己的环境里做：进行中都不标“无人执行”。
it('does not flag tasks the user or an external executor is doing as stranded', async ({ onTestFinished }) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const me = { kind: 'actor', actor: { kind: 'user', id: 'local' } } as const;
  const external = { kind: 'actor', actor: { kind: 'external' } } as const;
  const mineDoing = p.seed({ [p.roles.status]: p.doing, [p.roles.assignee]: me }),
    mineReview = p.seed({ [p.roles.status]: p.review, [p.roles.assignee]: me }),
    externalDoing = p.seed({ [p.roles.status]: p.doing, [p.roles.assignee]: external }),
    nobodyDoing = p.seed({ [p.roles.status]: p.doing }),
    nobodyReview = p.seed({ [p.roles.status]: p.review });
  const all = () => readManagementWindow(p.db, p.projectId, p.records, 'all', 0, 50);
  const flag = (id: string) => all().rows.find(r => r.rowId === id)?.stranded;
  expect([flag(mineDoing), flag(mineReview), flag(externalDoing), flag(nobodyDoing), flag(nobodyReview)]).toEqual([
    null,
    null,
    null,
    'unclaimed',
    'undelivered',
  ]);
  // 待审核本来就等人审核，与是否卡住无关；进行中的任务谁在做都不列。
  const waiting = readManagementWindow(p.db, p.projectId, p.records, 'waiting', 0, 50);
  const expected = [mineReview, nobodyReview].sort();
  expect(waiting.rows.map(r => r.rowId).sort()).toEqual(expected);
  const listed = z
    .object({ result: z.array(z.object({ rowId: z.string() }).passthrough()) })
    .parse(await p.cli(['task', 'waiting']));
  expect(listed.result.map(row => row.rowId).sort()).toEqual(expected);
  // 写入回执用同一判断：用户自己的和指给外部执行者的，同步为进行中都不提示；没有负责人的照常提示。
  const mineTodo = p.seed({ [p.roles.status]: p.todo, [p.roles.assignee]: me }),
    externalTodo = p.seed({ [p.roles.status]: p.todo, [p.roles.assignee]: external }),
    nobodyTodo = p.seed({ [p.roles.status]: p.todo });
  for (const row of [mineTodo, externalTodo]) {
    const synced = await p.cli(['write', 'set', p.table, row, revisionOf(p, row), p.roles.status, JSON.stringify(p.doing)]);
    expect(synced).toMatchObject({ ok: true });
    expect(synced.result).not.toHaveProperty('strandedTasks');
  }
  expect(
    await p.cli(['write', 'set', p.table, nobodyTodo, revisionOf(p, nobodyTodo), p.roles.status, JSON.stringify(p.doing)])
  ).toMatchObject({ ok: true, result: { strandedTasks: { doing: 1, review: 0 } } });
});

// 被引用卡片：普通表有状态列时显示状态；任务表只对依据、产出这类关系提示“此后未修改”。
it('shows the source status on backlink cards and flags stale sources only for input and output relations', async ({
  onTestFinished,
}) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const create = (table: string, spec: { name: string; taskRole?: 'inputs'; type: 'relation' | 'status'; options?: { name: string; category: 'todo' | 'done' }[] }) =>
    ok(
      changeColumn(p.db, p.projectId, {
        kind: 'create',
        containerId: table,
        viewId: null,
        expectedLayoutRevision: readLayout(p.db, table).revision,
        ...spec,
        ...(spec.type === 'relation' ? { targetTableId: p.table } : {}),
      })
    ).columnId;
  const inputs = create(p.table, { name: '依据', type: 'relation',taskRole:'inputs' });
  const target = p.seed({ [p.roles.status]: p.todo, [p.roles.instructions]: '人物设定' });
  const link = { kind: 'relation', targets: [{ kind: 'record', id: target }] } as const;
  const waiting = p.seed({ [p.roles.status]: p.todo, [p.roles.prerequisites]: link }),
    reading = p.seed({ [p.roles.status]: p.todo, [inputs]: link });
  // 普通表：有状态类型的列时卡片显示状态，而不是标题后第一列。
  const plain = p.otherId;
  const plainLink = create(plain, { name: '关联任务', type: 'relation' });
  const plainStatus = create(plain, { name: '验收', type: 'status', options: [{ name: '待验', category: 'todo' }] });
  const pending = readLayout(p.db, plain).columns.find(c => c.columnId === plainStatus)?.options?.[0].id;
  assert(pending);
  const plainRow = p.records.write({
    kind: 'create',
    containerId: plain,
    expectedRevision: 0,
    positionKey: 'a',
    cells: { [plainLink]: { value: link }, [plainStatus]: { value: pending } },
  });
  assert(plainRow.kind === 'written');
  // 目标之后改了值，三个来源都没再动。
  const current = p.records.read(target);
  assert(current);
  await new Promise(resolve => setTimeout(resolve, 5));
  p.records.write({ kind: 'set', id: target, expectedRevision: current.revision, cells: { [p.roles.instructions]: { value: '人物设定（改）' } } });
  const access = p.rowsFor(p.db, p.projectId).access;
  const cards = readBaseBacklinks(p.db, p.projectId, access, id => readLayout(p.db, id), p.table, target);
  const card = (id: string) => cards.find(c => c.id === id)?.source;
  expect(card(reading)?.staleSince).toEqual(expect.any(Number));
  expect(card(waiting)?.staleSince).toBeNull();
  expect(card(plainRow.receipt.id)).toMatchObject({ side: { text: '待验' }, staleSince: expect.any(Number) });
});

it('passes a release note to the next claimant once, preserves assignment and distinguishes an unclaimed import', async ({
  onTestFinished,
}) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const { cli, table, roles, seed } = p;
  const rowId = seed({
    [roles.status]: p.todo,
    [roles.assignee]: { kind: 'actor', actor: { kind: 'external' } },
  });
  const stranded = seed({ [roles.status]: p.doing });
  for (const action of ['release', 'claim']) {
    const problem = await cli(['task', action, table, stranded, '1', action]);
    expect(problem.code).toBe(action === 'claim' ? 'not_todo' : 'not_claimed');
    expect(problem.message).toContain('移回待办');
  }
  expect(await cli(['task', 'release', table, rowId, '1', 'empty'])).toMatchObject({
    code: 'not_claimed',
  });
  const start = ['task', 'claim', table, rowId, '1', 'start'];
  expect(await cli(start, 'editor', true)).toMatchObject({ ok: true });
  const busy = await cli(start, 'other', true);
  expect(busy.code).toBe('already_claimed');
  expect(busy.message).toContain('editor');
  expect(busy.message).toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/u);
  const note = '已完成第二章，请核对引用';
  const release = ['task', 'release', table, rowId, '3', 'pause', note];
  const released = await cli(release, 'editor', true);
  expect(released).toMatchObject({ ok: true, result: { version: 5, note } });
  expect(await cli(release, 'editor', true)).toEqual(released);
  expect(p.records.read(rowId)).toMatchObject({
    claimedByConversationId: null,
    lastActivityAt: null,
    values: { [roles.assignee]: { actor: { kind: 'external' } } },
  });
  const take = ['task', 'claim', table, rowId, '5', 'next'];
  const next = await cli(take, 'other', true);
  expect(next).toMatchObject({ ok: true, result: { releaseNote: note, releaseNoteAuthorLabel:'编辑' } });
  expect(await cli(['task', 'release', table, rowId, '7', 'finish'], 'other', true)).toMatchObject({
    ok: true,
  });
  const later = await cli(['task', 'claim', table, rowId, '9', 'later'], 'third', true);
  expect(later.ok).toBe(true);
  expect(later.result).not.toHaveProperty('releaseNote');
  expect(await cli(take, 'other', true)).toEqual(next);
  const history = [{ kind: 'release', note, authorKind: 'agent', authorLabel: '编辑' }];
  expect(p.ui({ action: 'notes', table, rowId })).toMatchObject({ result: history });
  expect(await cli(['read', 'row', table, rowId])).toMatchObject({
    result: { taskNotes: history },
  });
});

it('preserves the holder within doing, releases on pause and protects gated completion', async ({
  onTestFinished,
}) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const {
    table,
    roles: { status, instructions },
  } = p;
  const options = p.layout().columns.find(col => col.columnId === status)?.options ?? [];
  ok(
    human(p, table, {
      kind: 'options',
      containerId: table,
      columnId: status,
      options: [...options, { name: '暂停' }, { name: '校对中', category: 'doing' }],
    })
  );
  const row = p.seed({ [status]: p.todo, [instructions]: '篇一' });
  const set = (value: string, conversation = 'editor', line?: string) =>
    p.cli(
      ['write', 'set', table, row, revisionOf(p, row), status, JSON.stringify(value)],
      conversation,
      false,
      line
    );
  expect(
    await p.cli(['task', 'claim', table, row, '1', 'claim'], 'editor', false, 'child')
  ).toMatchObject({ ok: true });
  expect(await set(p.done, 'other')).toMatchObject({
    code: 'already_claimed',
    message: expect.stringContaining('editor'),
  });
  expect(await set(p.canceled)).toMatchObject({ code: 'not_claimant' });
  const continued = await set('校对中', 'editor', 'child');
  expect(continued.ok).toBe(true);
  expect(continued.result).not.toHaveProperty('strandedTasks');
  expect(p.records.read(row)?.claimedByConversationId).toBe('editor');
  expect(await set('暂停', 'editor', 'child')).toMatchObject({
    ok: true,
    result: { receipts: [{ revision: 6 }] },
  });
  expect(p.records.read(row)).toMatchObject({
    claimedByConversationId: null,
    lastActivityAt: null,
    revision: 6,
  });
  expect(await p.cli(['task', 'release', table, row, '6', 'again'])).toMatchObject({
    code: 'not_claimed',
  });
  expect(await set(p.done)).toMatchObject({ ok: true });
  p.acceptance();
  expect(await set(p.todo)).toMatchObject({ ok: true });
  expect(await set(p.done)).toMatchObject({
    code: 'approval_required',
    message: expect.stringContaining('等待审核'),
  });
  expect(await p.cli(['read', 'row', table, row])).toMatchObject({ result: { taskNotes: [] } });
  const runtime = p.rowsFor(p.db, p.projectId);
  const agent = { db: p.db, project: p.projectId, conversationId: 'editor' };
  const text = '提纲,交付环节\n篇一,定稿\n篇二,定稿\n篇三,校稿';
  expect(
    previewCsv(p.db, p.projectId, runtime, table, text, { match: '提纲' }, agent)
  ).toMatchObject({
    conflictCount: 0, approvalRequiredCount: 2,
    strandedTasks: { doing: 0, review: 1 },
    issues: [
      { row: 2, reason: expect.stringContaining('验收列') },
      { row: 3, code: 'approval_required' },
    ],
  });
  expect(
    await importCsv(
      p.db,
      p.projectId,
      runtime,
      {
        containerId: table,
        key: 'cancel',
        expectedRevision: p.layout().revision,
        text: '提纲,交付环节\n篇一,弃稿',
        match: '提纲',
        createColumns: [],
      },
      undefined,
      agent
    )
  ).toMatchObject({ committed: 1 });
  expect(p.records.read(row)?.values).toEqual({ [status]: p.canceled, [instructions]: '篇一' });
});

it('lets a person approve or return a synced review without a submission, including after the holder leaves doing', async ({
  onTestFinished,
}) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const { table, roles, cli, records, ui } = p;
  const {id: acceptance,passedId:gate} = p.acceptance();
  const row = p.seed({ [roles.status]: p.todo });
  expect(await cli(['task', 'claim', table, row, '1', 'take'])).toMatchObject({ ok: true });
  const edit = (id: string) =>
    cli(['write', 'set', table, id, revisionOf(p, id), roles.status, '"校稿"']);
  const direct = await edit(row);
  expect(direct).toMatchObject({
    ok: true,
    result: { receipts: [{ revision: 5 }], strandedTasks: { doing: 0, review: 1 } },
  });
  expect(records.read(row)).toMatchObject({
    claimedByConversationId: null,
    lastActivityAt: null,
    values: { [roles.status]: p.review },
  });
  expect(await cli(['task', 'mine'])).toMatchObject({ result: [] });
  const other = p.seed({ [roles.status]: p.todo });
  expect(await edit(other)).toMatchObject({
    ok: true,
    result: { strandedTasks: { doing: 0, review: 1 } },
  });
  const reviews = readManagementWindow(p.db, p.projectId, records, 'review', 0, 10);
  expect(reviews.rows.map(r => r.stranded)).toEqual(['undelivered', 'undelivered']);
  const grid = gridTaskProjection(p.db, p.projectId, records, table);
  assert(grid);
  for (const rowId of [row, other]) {
    const current = records.read(rowId);
    assert(current);
    expect(grid.row(current).actions).toMatchObject({
      approve: { visible: true, disabled: false },
      return: { visible: true, disabled: false },
    });
    expect(ui({ action: 'notes', table, rowId })).toMatchObject({ result: [] });
    expect(current.values[acceptance]).toBeUndefined();
  }
  expect(ui({ action: 'approve', table, rowId: row, revision: 5, key: 'accept' })).toMatchObject({
    ok: true,
  });
  expect(records.read(row)?.values).toMatchObject({
    [roles.status]: p.done,
    [acceptance]: gate,
  });
  expect(
    ui({ action: 'return', table, rowId: other, revision: 2, key: 'return', note: '请核对原稿' })
  ).toMatchObject({ ok: true });
  expect(records.read(other)?.values[roles.status]).toBe(p.todo);
  expect(await cli(['task', 'claim', table, other, '3', 'take-return'], 'other')).toMatchObject({
    ok: true,
    result: { returnNote: '请核对原稿' },
  });
  expect(
    await cli(['task', 'submit', table, other, '5', 'submit', '已核对'], 'other')
  ).toMatchObject({ ok: true });
  // 同步已有交付的待审核行时，回执和项目窗口都能识别原来的真实交付。
  const synced = await edit(other);
  expect(synced.ok).toBe(true);
  expect(synced.result).not.toHaveProperty('strandedTasks');
  expect(ui({ action: 'notes', table, rowId: other })).toMatchObject({
    result: [{ kind: 'submit' }, { kind: 'return' }],
  });
});

it('returns a submitted task with an attributed Agent note, leaving acceptance to the user', async ({
  onTestFinished,
}) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const { table, cli, roles, records } = p;
  const gate = p.acceptance();
  const id = p.seed({ [roles.status]: p.todo, [roles.instructions]: '修订' });
  expect(await cli(['task', 'claim', table, id, '1', 'start'], 'writer')).toMatchObject({
    ok: true,
  });
  expect(await cli(['task', 'claim', table, id, '3', 'repeat'], 'writer')).toMatchObject({
    code: 'already_claimed',
    message: expect.stringContaining('当前对话已领取'),
  });
  expect(await cli(['task', 'submit', table, id, '3', 'submit', '草稿'], 'writer')).toMatchObject({
    ok: true,
    result: { version: 5, authorLabel: 'writer' },
  });
  expect(await cli(['task', 'waiting'])).toMatchObject({
    result: [{ submissionNote: '草稿', submissionNoteAuthorLabel: 'writer' }],
  });
  const send = ['task', 'return', table, id, '5', 'revision', '补充出处'];
  const returned = await cli(send, 'manager', true);
  expect(returned).toMatchObject({
    ok: true,
    result: { version: 6, note: '补充出处', authorLabel: '编辑' },
  });
  expect(await cli(send, 'manager', true)).toEqual(returned);
  expect(await cli([...send.slice(0, -1), '其他意见'], 'manager', true)).toMatchObject({
    code: 'idempotency_conflict',
  });
  expect(records.read(id)?.values[roles.status]).toBe(p.todo);
  expect(records.read(id)?.values[gate.id]).toBeUndefined();
  const notes = [
    { kind: 'return', note: '补充出处', authorLabel: '编辑' },
    { kind: 'submit', note: '草稿', authorLabel: 'writer' },
  ];
  expect(p.ui({ action: 'notes', table, rowId: id })).toMatchObject({ result: [
    { ...notes[0], authorKind: 'agent' },
    { kind: 'submit', authorKind: 'agent', authorLabel: null },
  ] });
  expect(await cli(['read', 'row', table, id])).toMatchObject({ result: { taskNotes: notes } });
  expect(await cli(['task', 'claim', table, id, '6', 'again'], 'writer')).toMatchObject({
    result: { returnNote: '补充出处', returnNoteAuthorLabel: '编辑' },
  });
  const second = p.seed({ [roles.status]: p.review, [gate.id]: gate.passedId });
  expect(
    await cli(['task', 'return', table, second, '1', 'revision', '再检查'], 'other')
  ).toMatchObject({ ok: true });
  expect(records.read(second)?.values[gate.id]).toBe(gate.passedId);
  expect(p.ui({ action: 'notes', table, rowId: second })).toMatchObject({
    result: [{ kind: 'return', authorKind: 'agent', authorLabel: null }],
  });
  const claim = ['task', 'claim', table, second, '2', 'claim-again'];
  const claimed = await cli(claim);
  expect(claimed).toMatchObject({ result: { returnNoteAuthorLabel: 'other' } });
  expect(await cli(claim)).toEqual(claimed);
});

it('keeps an unsigned release anonymous in history while the next claimant can trace it', async ({
  onTestFinished,
}) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const { table, cli, db } = p;
  const rowId = p.seed({ [p.roles.status]: p.todo });
  await cli(['task', 'claim', table, rowId, '1', 'claim'], 'previous');
  await cli(['task', 'release', table, rowId, '3', 'release', '明天继续'], 'previous');
  db.prepare(`UPDATE base_task_handoffs SET receipt_json = json_remove(receipt_json, '$.authorLabel')
    WHERE row_id=? AND action='release'`).run(rowId);
  expect(p.ui({ action: 'notes', table, rowId })).toMatchObject({
    result: [{ kind: 'release', authorKind: 'agent', authorLabel: null }],
  });
  const claim = ['task', 'claim', table, rowId, '5', 'next'];
  const next = await cli(claim);
  expect(next).toMatchObject({ result: { releaseNote: '明天继续', releaseNoteAuthorLabel: 'previous' } });
  expect(await cli(claim)).toEqual(next);
});

it('keeps external names and only uses a legacy handoff conversation as a CLI label', async ({
  onTestFinished,
}) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const { table, cli, db } = p;
  const rowId = p.seed({ [p.roles.status]: p.todo });
  const notes = () => p.ui({ action: 'notes', table, rowId });
  expect(await cli(['task', 'claim', table, rowId, '1', 'start'], 'terminal', true)).toMatchObject({ ok: true });
  const submit = ['task', 'submit', table, rowId, '3', 'done', '交稿'];
  expect(await cli(submit, 'terminal', true)).toMatchObject({ result: { authorLabel: '编辑' } });
  expect(notes()).toMatchObject({ result: [{ kind: 'submit', authorKind: 'agent', authorLabel: '编辑' }] });
  // 早期交接只留了对话身份。详情不应直接展示 ID，命令行重放仍可定位交付者。
  db.prepare(`UPDATE base_task_handoffs SET receipt_json = json_remove(receipt_json, '$.authorLabel')
    WHERE row_id=? AND action='submit'`).run(rowId);
  expect(notes()).toMatchObject({ result: [{ kind: 'submit', authorKind: 'agent', authorLabel: null }] });
  expect(await cli(submit, 'terminal', true)).toMatchObject({ result: { authorLabel: 'terminal' } });
  expect(await cli(['read', 'row', table, rowId])).toMatchObject({ result: { taskNotes: [{ authorLabel: 'terminal' }] } });
  expect(await cli(['task', 'waiting'])).toMatchObject({ result: [{ submissionNoteAuthorLabel: 'terminal' }] });
  expect(p.ui({ action: 'waiting', projectId: p.projectId })).toMatchObject({ result: [{ submissionNoteAuthorLabel: null }] });
});

// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { computed, effectScope, ref } from 'vue';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { withActionActor } from 'src/domains/action-ledger';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import { executeColumnMessage } from '../base/src/backend/features/columnManagement/executeMessage';
import type { BaseColumnOperations, BaseRowWindowSource } from '../base/src/shared';
import {
  changeResult,
  columnMessage,
  createManyResult,
  previewResult,
  tagsResult,
} from '../base/src/shared/features/columnManagement/messages';
import { gridColumns } from '../base/src/renderer/features/baseDocument/gridColumns';
import {
  GRID_MESSAGES_EN,
  defaultGridMessageTranslate,
  formatGridMessage,
} from '../base/src/renderer/features/grid/definitions/gridMessages';
import type { BaseGridColumn } from '../base/src/renderer/features/grid/definitions/gridTypes';
import {
  TASK_COMPANION_DEFAULTS,
  listTaskColumnChoices,
  taskColumnHolders,
} from '../base/src/renderer/features/grid/functions/taskColumns';
import { submitNewColumns } from '../base/src/renderer/features/grid/orchestration/submitNewColumns';
import { useGridAddColumn } from '../base/src/renderer/features/grid/orchestration/useGridAddColumn';
import { useGridColumnMenu } from '../base/src/renderer/features/grid/orchestration/useGridColumnMenu';
import {
  clearTableUndoHistory,
  useTableUndoHistory,
} from '../base/src/renderer/features/grid/orchestration/useTableUndoHistory';
import { createColumnOpsHarness } from '../base/src/renderer/features/grid/testing/columnMenuHarness';
import { attachProjectCli } from './fixtures/baseCli';
import { baseWorkspace } from './fixtures/baseProject';

const added = z.object({ columnId: z.string() });
const newRow = z.object({ receipts: z.tuple([z.object({ id: z.string() })]) });
const runActor = {
  kind: 'run',
  runId: 'base-run',
  rootRunId: 'base-run',
  parentRunId: null,
  toolCallId: null,
  conversationId: 'base-test',
} as const;
const englishMessages = new Map<string, string>(Object.entries(GRID_MESSAGES_EN));
const english = (key: string) => englishMessages.get(key) ?? key;
const zh = defaultGridMessageTranslate;

/** 只替换跨进程传输：网格的列操作直接进后端的同一个消息入口，回执照常按合同解析。 */
function columnOperations(db: Parameters<typeof executeColumnMessage>[0], projectId: string): BaseColumnOperations {
  const run = (message: unknown) =>
    withActionActor({ kind: 'user' }, () => executeColumnMessage(db, projectId, columnMessage.parse(message)));
  return {
    createMany: async request => createManyResult.parse(run({ op: 'columnCreateMany', request })),
    listTags: async containerId => tagsResult.parse(run({ op: 'columnTags', request: { containerId } })).result,
    previewType: async request => previewResult.parse(run({ op: 'columnPreview', request })),
    apply: async request => changeResult.parse(run({ op: 'columnChange', request })),
  };
}

async function fixture() {
  const p = await attachProjectCli(await baseWorkspace());
  const { tableId: table, db, projectId, command, locator } = p;
  const layout = () => readLayout(db, table);
  const add = (input: unknown) =>
    command(['structure', 'column-add', table, String(layout().revision), '--file', locator], input);
  const task = (args: string[]) => command(['task', args[0], table, ...args.slice(1)], undefined, 0, false, runActor);
  const ops = columnOperations(db, projectId);
  const columns = (): readonly BaseGridColumn[] => gridColumns(layout(), layout().columns).columns;
  return { ...p, table, layout, add, task, ops, columns };
}

/** 网格里的列头菜单加表级撤销历史，接真实后端；每次写入后按新布局重新投影列。 */
function gridMenu(p: Awaited<ReturnType<typeof fixture>>) {
  const columns = ref(p.columns());
  const target = () => ({ viewId: null, expectedLayoutRevision: p.layout().revision });
  const source = ref<BaseRowWindowSource>({
    ...createColumnOpsHarness(p.ops).source,
    layoutTarget: target(),
  });
  const refresh = () => {
    columns.value = p.columns();
    source.value = { ...source.value, layoutTarget: target() };
  };
  const scope = effectScope();
  const built = scope.run(() => {
    const history = useTableUndoHistory({
      containerId: ref(p.table),
      source,
      updateLayoutRevision: refresh,
    });
    const menu = useGridColumnMenu({
      source,
      containerId: ref(p.table),
      resolvedColumns: computed(() => columns.value),
      hiddenColumns: computed(() => []),
      getLayoutTarget: target,
      updateLayoutRevision: refresh,
      hideColumn: async () => true,
      restoreHiddenColumn: async () => true,
      refreshWindow: refresh,
      countTableRows: async () => 0,
      onRecordColumnUndo: step => history.recordStep(step),
    });
    return { menu, history };
  });
  assert(built);
  const column = (label: string) => {
    const found = columns.value.find(c => c.label === label);
    assert(found, `找不到列 ${label}`);
    return found;
  };
  return {
    ...built,
    source,
    column,
    /** 别处的写入（新建列弹层）后，页面经变更推送重读布局；这里直接重读。 */
    refresh,
    dispose: () => {
      scope.stop();
      clearTableUndoHistory(p.table);
    },
  };
}

it('creates a task table from the type menu in one write, named in the interface language, and then marks those types as added', async ({
  onTestFinished,
}) => {
  const p = await fixture();
  onTestFinished(p.close);
  const { columnId: title } = added.parse(await p.add({ type: 'text', name: '标题' }));
  // 插入位置相对视图里的可见列，与网格从列头“在右侧插入”时一样。
  editLayout(p.db, p.projectId, p.table, p.layout().revision, {
    kind: 'add',
    view: {
      id: 'all',
      type: 'grid',
      name: '全部',
      visibleColumns: [{ columnId: title }],
      filter: { match: 'all', conditions: [] },
      order: { hasSort: false, sorts: [] },
      group: null,
      rowHeight: 36,
    },
  });
  const before = p.layout().revision;

  const created = await submitNewColumns(
    p.ops,
    english,
    { containerId: p.table, viewId: 'all', expectedLayoutRevision: before },
    {
      name: 'Task status',
      type: 'status',
      taskType: 'task_status',
      companions: TASK_COMPANION_DEFAULTS,
      allowSimilar: false,
      placement: { anchorColumnId: title, side: 'right' },
    }
  );

  assert(created.ok, created.ok ? '' : created.message);
  const names = ['Task status', 'Assignee', 'Priority', 'Due date', 'Task brief'];
  expect(created.columns.map(c => c.name)).toEqual(names);
  // 一个事务建完，布局只升一次；插在右侧时仍按界面上的先后排开。
  const layout = p.layout();
  expect(layout.revision).toBe(before + 1);
  const label = (id: string) => layout.columns.find(c => c.columnId === id);
  expect(layout.views[0]?.visibleColumns.map(c => [label(c.columnId)?.label, label(c.columnId)?.taskRole])).toEqual([
    ['标题', undefined],
    ['Task status', 'status'],
    ['Assignee', 'assignee'],
    ['Priority', 'priority'],
    ['Due date', 'due'],
    ['Task brief', 'instructions'],
  ]);
  const status = layout.columns.find(c => c.taskRole === 'status');
  expect(status?.options?.map(o => [o.name, o.category])).toEqual([
    ['Triage', 'todo'],
    ['To do', 'todo'],
    ['In progress', 'doing'],
    ['In review', 'review'],
    ['Done', 'done'],
    ['Canceled', 'canceled'],
  ]);
  expect(status?.unclaimableOptionIds).toEqual([status?.options?.[0]?.id]);
  expect(layout.columns.find(c => c.taskRole === 'priority')?.options?.map(o => o.name)).toEqual([
    'Urgent',
    'High',
    'Normal',
    'Low',
  ]);

  const choices = listTaskColumnChoices(english, taskColumnHolders(p.columns()), 'create');
  expect(Object.fromEntries(choices.map(c => [c.value, c.disabledReason]))).toEqual({
    task_status: 'Added: Task status',
    task_assignee: 'Added: Assignee',
    task_priority: 'Added: Priority',
    task_due: 'Added: Due date',
    task_brief: 'Added: Task brief',
    task_inputs: null,
    task_outputs: null,
    task_prerequisites: null,
    task_acceptance: null,
  });
});

it('undoes a batch of new task columns in one step and redoes them in one step, saying what could only come back as a plain column', async ({
  onTestFinished,
}) => {
  const p = await fixture();
  onTestFinished(p.close);
  await p.add({ type: 'text', name: '标题' });
  const grid = gridMenu(p);
  onTestFinished(grid.dispose);
  const scope = effectScope();
  onTestFinished(() => scope.stop());
  const addColumn = scope.run(() =>
    useGridAddColumn({
      table: { source: grid.source.value, containerId: p.table, columnIds: [] },
      translate: zh,
      onAddColumn: () => {},
      hasColumnOperations: () => true,
      currentLayoutTarget: () => ({ viewId: null, expectedLayoutRevision: p.layout().revision }),
      updateLayoutRevision: grid.refresh,
      recordStep: step => grid.history.recordStep(step),
    })
  );
  assert(addColumn);
  const labels = () => p.layout().columns.map(c => [c.label, c.taskRole]);

  addColumn.requestAddOrInsertColumn({ anchorEl: document.createElement('button') });
  await addColumn.submitInternalAddPopover({
    name: '任务状态',
    type: 'status',
    taskType: 'task_status',
    companions: TASK_COMPANION_DEFAULTS,
    allowSimilar: false,
  });
  const created = [
    ['标题', undefined],
    ['任务状态', 'status'],
    ['负责人', 'assignee'],
    ['优先级', 'priority'],
    ['截止日期', 'due'],
    ['任务说明', 'instructions'],
  ];
  expect(labels()).toEqual(created);

  // 点一次“创建 5 列”只算一步：按一次撤销全部移除，撤销栈随之清空。
  await grid.history.undo();
  expect(labels()).toEqual([['标题', undefined]]);
  expect(grid.history.toolbarState.value).toMatchObject({ canUndo: false, canRedo: true });
  // 按一次重做全部恢复，任务用途照旧。
  await grid.history.redo();
  expect(labels()).toEqual(created);
  expect(grid.history.toolbarState.value).toMatchObject({ canUndo: true, canRedo: false });

  // 撤销后别处又建了任务状态列：重做时那一列只能恢复成普通列，提示规则与撤销删除时相同，其余几列照常恢复。
  await grid.history.undo();
  const rival = await submitNewColumns(
    p.ops,
    zh,
    { containerId: p.table, viewId: null, expectedLayoutRevision: p.layout().revision },
    { name: '进度', type: 'status', taskType: 'task_status', allowSimilar: false }
  );
  assert(rival.ok, rival.ok ? '' : rival.message);
  grid.refresh();
  await grid.history.redo();
  // 恢复的列回到原来的位置，排在之后新建的“进度”前面。
  expect(labels()).toEqual([
    ['标题', undefined],
    ['任务状态', undefined],
    ['负责人', 'assignee'],
    ['优先级', 'priority'],
    ['截止日期', 'due'],
    ['任务说明', 'instructions'],
    ['进度', 'status'],
  ]);
  expect(grid.history.notice.value).toBe(formatGridMessage(zh, 'base.grid.taskColumn.undoSkipped'));
  expect(grid.history.noticeIsError.value).toBe(false);
});

it('adds new task status options without a category so agents cannot claim them until the user picks to do', async ({
  onTestFinished,
}) => {
  const p = await fixture();
  onTestFinished(p.close);
  await p.add({ type: 'text', name: '标题' });
  await p.add({ type: 'task_status' });
  await p.add({ type: 'status', name: '阶段', options: [{ name: '构思', category: 'todo' }] });
  const grid = gridMenu(p);
  onTestFinished(grid.dispose);
  const { menu } = grid;
  const dialog = () => {
    const current = menu.activeDialog.value;
    assert(current);
    return current;
  };
  const taskStatus = p.columns().find(c => c.taskRole === 'status');
  assert(taskStatus);

  // 普通状态列的新选项仍默认待办；任务状态列的新选项不带类别。
  menu.openEditDialog(grid.column('阶段'));
  menu.addOptionDraft();
  expect(dialog().drafts.at(-1)?.category).toBe('todo');
  menu.closeDialog();

  menu.openEditDialog(grid.column(taskStatus.label));
  menu.addOptionDraft();
  const added = dialog().drafts.at(-1);
  assert(added);
  expect(added.category).toBe('');
  menu.updateOptionDraft(added.key, { name: '暂停' });
  expect(await menu.submitEdit()).toBe(true);
  expect(grid.column(taskStatus.label).options?.find(o => o.name === '暂停')?.category).toBeUndefined();

  // 用了这个状态的行 Agent 领不了；用户改成待办后才能领取。
  const rowId = newRow.parse(
    await p.command(['write', 'add', p.table, '--file', p.locator], { [taskStatus.label]: '暂停' })
  ).receipts[0].id;
  expect(await p.command(['task', 'claim', p.table, rowId, '1', 'paused'], undefined, 1, false, runActor)).toMatchObject({
    code: 'not_todo',
  });
  await p.command(['write', 'set', p.table, rowId, '1', taskStatus.label, '"待办"']);
  await p.task(['claim', rowId, '2', 'todo']);
});

it('keeps triage markers and non-claimability when creating an option inline in a task status cell', async ({
  onTestFinished,
}) => {
  const p = await fixture();
  onTestFinished(p.close);
  await p.add({ type: 'text', name: '标题' });
  await p.add({ type: 'task_status' });
  const storedBefore = p.layout().columns.find(c => c.taskRole === 'status');
  assert(storedBefore);
  const triageId = storedBefore.unclaimableOptionIds?.[0];
  assert(triageId);
  const triageName = storedBefore.options?.find(option => option.id === triageId)?.name;
  assert(triageName);
  const rowId = newRow.parse(
    await p.command(['write', 'add', p.table, '--file', p.locator], {
      [storedBefore.label ?? '']: triageName,
    })
  ).receipts[0].id;
  expect(
    await p.command(['task', 'claim', p.table, rowId, '1', 'before'], undefined, 1, false, runActor)
  ).toMatchObject({ code: 'not_claimable' });

  const grid = gridMenu(p);
  onTestFinished(grid.dispose);
  const appended = await grid.menu.appendOptionToColumn(grid.column(storedBefore.label ?? ''), '暂停');
  expect(appended).toMatchObject({ ok: true, alreadyExisted: false });

  const storedAfter = p.layout().columns.find(c => c.columnId === storedBefore.columnId);
  assert(storedAfter);
  expect(storedAfter.options?.find(option => option.id === triageId)?.category).toBe('todo');
  expect(storedAfter.unclaimableOptionIds).toEqual([triageId]);
  // 任务状态列的新选项和列设置里新加的选项一样不带类别。
  expect(storedAfter.options?.find(option => option.name === '暂停')).toMatchObject({
    name: '暂停',
  });
  expect(storedAfter.options?.find(option => option.name === '暂停')?.category).toBeUndefined();
  expect(
    await p.command(['task', 'claim', p.table, rowId, '1', 'after'], undefined, 1, false, runActor)
  ).toMatchObject({ code: 'not_claimable' });
});

it('shows triage as its own display category and preserves the stored marker when column settings edit options', async ({
  onTestFinished,
}) => {
  const p = await fixture();
  onTestFinished(p.close);
  await p.add({ type: 'text', name: '标题' });
  await p.add({ type: 'task_status' });
  const storedBefore = p.layout().columns.find(c => c.taskRole === 'status');
  assert(storedBefore);
  const triageId = storedBefore.unclaimableOptionIds?.[0];
  assert(triageId);
  const projected = p.columns().find(c => c.id === storedBefore.columnId);
  assert(projected);
  expect(projected.options?.find(o => o.id === triageId)?.category).toBe('triage');

  const grid = gridMenu(p);
  onTestFinished(grid.dispose);
  grid.menu.openEditDialog(grid.column(storedBefore.label ?? ''));
  const dialog = grid.menu.activeDialog.value;
  assert(dialog?.kind === 'edit');
  const triageDraft = dialog.drafts.find(draft => draft.id === triageId);
  assert(triageDraft);
  expect(triageDraft.category).toBe('triage');
  // 改色、改名与拖动排序后保存，仍按原 ID 保留待分诊标记。
  grid.menu.updateOptionDraft(triageDraft.key, { name: '待分类', color: 'orange' });
  grid.menu.moveOptionDraft(0, 1);
  expect(await grid.menu.submitEdit()).toBe(true);

  const storedAfter = p.layout().columns.find(c => c.columnId === storedBefore.columnId);
  assert(storedAfter);
  expect(storedAfter.options?.find(o => o.id === triageId)).toMatchObject({
    name: '待分类',
    category: 'todo',
    color: 'orange',
  });
  expect(storedAfter.unclaimableOptionIds).toEqual([triageId]);
  expect(
    p.columns().find(c => c.id === storedBefore.columnId)?.options?.find(o => o.id === triageId)
      ?.category
  ).toBe('triage');
});

it('converts a column to task status in the edit dialog, edits triage, explains refusals and says what undo could not restore', async ({
  onTestFinished,
}) => {
  const p = await fixture();
  onTestFinished(p.close);
  await p.add({ type: 'text', name: '标题' });
  await p.add({ type: 'select', name: '阶段', options: [{ name: '未分类' }] });
  const grid = gridMenu(p);
  onTestFinished(grid.dispose);
  const { menu, history } = grid;
  const dialog = () => {
    const current = menu.activeDialog.value;
    assert(current);
    return current;
  };

  // 没有待办类别的选项时说清要先做什么，不留在含糊的失败上。
  menu.openEditDialog(grid.column('阶段'));
  await menu.selectChangeTypeTarget('task_status');
  expect(dialog().error).toBe(formatGridMessage(zh, 'base.grid.taskColumn.missingTodo'));
  menu.closeDialog();

  menu.openEditDialog(grid.column('阶段'));
  menu.updateOptionDraft(dialog().drafts[0]!.key, { category: 'todo' });
  menu.addOptionDraft();
  menu.updateOptionDraft(dialog().drafts[1]!.key, { name: '进行', category: 'doing' });
  expect(await menu.submitEdit()).toBe(true);

  menu.openEditDialog(grid.column('阶段'));
  await menu.selectChangeTypeTarget('task_status');
  expect(dialog().preview?.taskRole).toBe('status');
  expect(await menu.submitEdit()).toBe(true);
  expect(grid.column('阶段')).toMatchObject({ type: 'status', taskRole: 'status' });

  // 待分诊只在任务状态列的类别里出现；保存后本表记下不领取标记，再打开仍显示待分诊。
  menu.openEditDialog(grid.column('阶段'));
  menu.addOptionDraft();
  menu.updateOptionDraft(dialog().drafts[2]!.key, { name: '排队', category: 'todo' });
  menu.updateOptionDraft(dialog().drafts[0]!.key, { category: 'triage' });
  expect(await menu.submitEdit()).toBe(true);
  const stage = grid.column('阶段');
  expect(stage.unclaimableOptionIds).toEqual([stage.options?.[0]?.id]);
  menu.openEditDialog(stage);
  expect(dialog().drafts.map(d => [d.name, d.category])).toEqual([
    ['未分类', 'triage'],
    ['进行', 'doing'],
    ['排队', 'todo'],
  ]);
  menu.closeDialog();

  // 有任务正被领取时，改类型和删除都被拒，提示写明条数。
  const rowId = newRow.parse(
    await p.command(['write', 'add', p.table, '--file', p.locator], { 阶段: '排队' })
  ).receipts[0].id;
  await p.task(['claim', rowId, '1', 'only']);
  const claimed = formatGridMessage(zh, 'base.grid.taskColumn.claimed', { count: 1 });
  menu.openEditDialog(grid.column('阶段'));
  await menu.selectChangeTypeTarget('select');
  expect(dialog().error).toBe(claimed);
  menu.closeDialog();
  expect(await menu.removeColumnDirect(grid.column('阶段'))).toBe(false);
  expect(menu.notice.value).toEqual({ text: claimed, isError: true });
  await p.task(['release', rowId, '3', rowId]);

  // 撤销把任务说明改回普通列这一步时，本表已有新的任务说明列，只能恢复成普通列，并照实告诉人。
  const brief = await submitNewColumns(
    p.ops,
    zh,
    { containerId: p.table, viewId: null, expectedLayoutRevision: p.layout().revision },
    { name: '说明', type: 'text', taskType: 'task_brief', allowSimilar: false }
  );
  assert(brief.ok, brief.ok ? '' : brief.message);
  grid.refresh();
  menu.openEditDialog(grid.column('说明'));
  await menu.selectChangeTypeTarget('text');
  expect(await menu.submitEdit()).toBe(true);
  const replacement = await submitNewColumns(
    p.ops,
    zh,
    { containerId: p.table, viewId: null, expectedLayoutRevision: p.layout().revision },
    { name: '要求', type: 'text', taskType: 'task_brief', allowSimilar: false }
  );
  assert(replacement.ok, replacement.ok ? '' : replacement.message);
  grid.refresh();
  await history.undo();
  expect(history.notice.value).toBe(formatGridMessage(zh, 'base.grid.taskColumn.undoSkipped'));
  expect(history.noticeIsError.value).toBe(false);
  expect(p.layout().columns.filter(c => c.taskRole === 'instructions').map(c => c.label)).toEqual(['要求']);
});

it('names the two acceptance options in the interface language and refuses any other count or a category', async ({
  onTestFinished,
}) => {
  const p = await fixture();
  onTestFinished(p.close);
  await p.add({ type: 'text', name: 'Title' });

  // 数量不对或带类别都拒绝，表不变。新建规格本身不接受选项 ID。
  for (const options of [
    [{ name: 'Passed' }],
    [{ name: 'Passed' }, { name: 'Not passed' }, { name: 'Maybe' }],
    [{ name: 'Passed', category: 'done' as const }, { name: 'Not passed' }],
  ]) {
    const receipt = await p.ops.apply({
      kind: 'create',
      containerId: p.table,
      expectedLayoutRevision: p.layout().revision,
      name: 'Acceptance',
      type: 'select',
      taskRole: 'acceptance',
      viewId: null,
      options,
    });
    expect(receipt).toMatchObject({ ok: false, code: 'fixed_acceptance_options' });
  }
  expect(p.layout().columns.some(c => c.taskRole === 'acceptance')).toBe(false);

  const created = await submitNewColumns(
    p.ops,
    english,
    { containerId: p.table, viewId: null, expectedLayoutRevision: p.layout().revision },
    { name: 'Acceptance', type: 'select', taskType: 'task_acceptance', allowSimilar: false }
  );
  assert(created.ok, created.ok ? '' : created.message);
  const acceptance = p.layout().columns.find(c => c.taskRole === 'acceptance');
  // 名称按界面语言，ID 由后端登记，第一个是通过、第二个是未通过。
  expect(acceptance?.options?.map(o => [o.name, o.color])).toEqual([
    ['Passed', 'green'],
    ['Not passed', 'red'],
  ]);
  expect(acceptance?.acceptance).toEqual({
    passedId: acceptance?.options?.[0]?.id,
    rejectedId: acceptance?.options?.[1]?.id,
  });
});

it('keeps the default acceptance option names when the command line passes none', async ({ onTestFinished }) => {
  const p = await fixture();
  onTestFinished(p.close);
  await p.add({ type: 'task_acceptance' });
  expect(p.layout().columns.find(c => c.taskRole === 'acceptance')?.options?.map(o => o.name)).toEqual([
    '通过',
    '未通过',
  ]);
});

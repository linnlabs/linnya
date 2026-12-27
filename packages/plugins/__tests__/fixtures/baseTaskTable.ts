import assert from 'node:assert/strict';
import { z } from 'zod';
import type { SemanticRecordValue } from '@plugin/backend/semanticRecords';
import { createBackendPluginRendererEvent } from 'src/plugin-sdk/backend/pluginIpcRuntime';
import { withActionActor } from 'src/domains/action-ledger';
import { createBaseCli } from '../../base/src/cli';
import { createBaseRows } from '../../base/src/backend/features/rowWindow/runtime';
import { handleTaskRequest } from '../../base/src/backend/adapters/taskIpc';
import { readLayout } from '../../base/src/backend/features/baseDocument/content';
import { changeColumn } from '../../base/src/backend/features/columnManagement/manageColumns';
import type { BaseColumnMutation } from '../../base/src/shared/definitions/columnOperations';
import { baseWorkspace } from './baseProject';

/**
 * 一张写稿任务表：状态（排队/写作中/校稿/定稿/弃稿）、提纲（说明）、执笔、交期、级别、依赖章节、稿件。
 * cli 以指定对话的身份跑 linnya base，ui 以界面上的人的身份发任务请求。
 */
export async function taskTable(path?: string) {
  const p = await baseWorkspace(path),
    { tableId: table, db, projectId } = p,
    rowsFor = createBaseRows();
  const commandLine = createBaseCli(rowsFor);
  const { records } = rowsFor(db, projectId).access;
  const layout = () => readLayout(db, table);
  function add(
    spec: Pick<
      Extract<BaseColumnMutation, { kind: 'create' }>,
      'name' | 'type' | 'taskRole' | 'options' | 'targetTableId'
    >
  ) {
    const res = changeColumn(db, projectId, {
      kind: 'create',
      containerId: table,
      expectedLayoutRevision: layout().revision,
      viewId: null,
      ...spec,
    });
    assert(res.ok, JSON.stringify(res));
    return res.result.columnId;
  }
  const status = add({
    name: '交付环节', taskRole: 'status',
    type: 'status',
    options: [
      { name: '排队', category: 'todo' },
      { name: '写作中', category: 'doing' },
      { name: '校稿', category: 'review' },
      { name: '定稿', category: 'done' },
      { name: '弃稿', category: 'canceled' },
    ],
  });
  const instructions = add({ name: '提纲', taskRole: 'instructions', type: 'text' }),
    assignee = add({ name: '执笔', taskRole: 'assignee', type: 'assignee' }),
    due = add({ name: '交期', taskRole: 'due', type: 'date' }),
    priority = add({ name: '级别', taskRole: 'priority', type: 'select', options: [{ name: '紧急' }, { name: '常规' }] }),
    prerequisites = add({ name: '依赖章节', taskRole: 'prerequisites', type: 'relation', targetTableId: table }),
    outputs = add({ name: '稿件', taskRole: 'outputs', type: 'relation', targetTableId: p.otherId });
  const roles = { status, instructions, assignee, due, priority, prerequisites, outputs };
  function acceptance(name = '验收') {
    const id = add({name, taskRole:'acceptance', type:'select'});
    const result = layout().columns.find(c=>c.columnId===id)?.acceptance;
    assert(result);
    return {id,...result};
  }
  const [todo, doing, review, done, canceled] =
    layout()
      .columns.find(c => c.columnId === status)
      ?.options?.map(o => o.id) ?? [];
  function seed(values: Record<string, SemanticRecordValue>) {
    const result = records.write({
      kind: 'create',
      containerId: table,
      expectedRevision: 0,
      positionKey: 'a',
      cells: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value }])),
    });
    assert(result.kind === 'written', JSON.stringify(result));
    return result.receipt.id;
  }
  /** external 为 'unnamed' 时，外部执行者没有自报名称。subrun 给出时，命令由这个对话里主运行派出的子运行执行。 */
  async function cli(argv: string[], conversationId = 'editor', external: boolean | 'unnamed' = false, subrun?: string) {
    const command = commandLine.prepare({
      argv,
      conversationRoot: process.cwd(),
      invocationId: 'tasks',
    });
    assert(command?.status === 'ready');
    const root = `run-${conversationId}`;
    const run = subrun
      ? { kind: 'subrun' as const, runId: subrun, rootRunId: root, parentRunId: root }
      : { kind: 'run' as const, runId: root, rootRunId: root, parentRunId: null };
    const actor = { ...run, toolCallId: null, conversationId };
    const result = await withActionActor(external ? { kind: 'external', run: actor } : actor, () =>
      command.plan.execute({
        hostContext: p.context,
        projectId,
        conversationId,
        agentRunId: run.runId,
        externalSender: external ? { entry: 'linnya_cli', ...(external === 'unnamed' ? {} : { name: '编辑' }) } : undefined,
        signal: new AbortController().signal,
      })
    );
    return z
      .object({
        ok: z.boolean(),
        code: z.string().optional(),
        result: z.unknown().optional(),
        message: z.string().optional(),
        failure: z.unknown().optional(),
      })
      .parse(JSON.parse(result.stdout));
  }
  const event = createBackendPluginRendererEvent({
    rendererSessionId: 'reviewer',
    signal: new AbortController().signal,
  });
  const ui = (request: unknown) => handleTaskRequest(db, rowsFor, event, request);
  return {
    ...p,
    event,
    table,
    rowsFor,
    records,
    roles,
    acceptance,
    seed,
    cli,
    ui,
    todo,
    doing,
    review,
    done,
    canceled,
    layout,
  };
}

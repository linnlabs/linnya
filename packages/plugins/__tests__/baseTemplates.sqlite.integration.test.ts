import assert from 'node:assert/strict';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { setTimeout as nextTurn } from 'node:timers/promises';
import { it, expect, onTestFinished, vi } from 'vitest';
import { z } from 'zod';
import { attachProjectCli } from './fixtures/baseCli';
import { baseWorkspace } from './fixtures/baseProject';
import {
  listWorkspaceDocumentIds,
  readWorkspaceDocumentIdentity,
} from '@plugin/backend/workspaceDocumentProjection';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { createSemanticRecordPort } from '@plugin/backend/semanticRecords';
import { projectManagement } from '../base/src/backend/features/projectManagement/overview';
import * as catalog from '../base/src/backend/features/projectTemplates/catalog';
import { initializeTemplate } from '../base/src/backend/features/projectTemplates/initialize';
import { taskBindings } from '../base/src/backend/features/tasks/bindings';
it.each(['novel', 'research'] as const)(
  'initializes %s with independent tables, working task roles and views',
  async key => {
    const p = await baseWorkspace();
    onTestFinished(async () => {
      await nextTurn(0);
      p.close();
    });
    initializeTemplate(p.db, p.projectId, key);
    const result = projectManagement(
      p.db,
      p.projectId,
      createSemanticRecordPort(p.hookDb, p.projectId)
    );
    // 任务表不放示例：新项目里没有可领的任务，Agent 不会先领走一条假任务。
    expect(result.tasks).toEqual([]);
    const table = result.tables.find(t =>
      readLayout(p.db, t.id).columns.some(c => c.type === 'status')
    );
    assert(table);
    const status = readLayout(p.db, table.id).columns.find(c => c.type === 'status');
    assert(status?.options);
    const runtime = createBaseRows()(p.db, p.projectId);
    expect(status.options.map(o => [o.category, o.color])).toEqual([
      ['todo', 'gray'],
      ['doing', 'blue'],
      ['review', 'orange'],
      ['done', 'green'],
      ['canceled', 'red'],
    ]);
    for (const [i, value] of [
      null,
      ...status.options
        .slice()
        .reverse()
        .map(o => o.id),
    ].entries()) {
      assert.equal(
        runtime.access.records.write({
          kind: 'create',
          expectedRevision: 0,
          containerId: table.id,
          positionKey: String(i),
          cells: { [status.columnId]: { value } },
        }).kind,
        'written'
      );
    }
    expect(
      (
        await runtime.source.groups({ containerId: table.id, sorts: [] }, status.columnId)
      ).groups.map(g => g.key)
    ).toEqual([...status.options.map(o => o.id), null]);
    for (const spec of catalog.templates[key]) {
      const table = result.tables.find(t => t.name === `${spec.name}.base`);
      assert(table);
      const layout = readLayout(p.db, table.id);
      expect(layout.columns.map(c => c.label)).toEqual(spec.fields.map(f => f.name));
      expect(layout.views.length).toBeGreaterThan(0);
    }
    expect(
      result.tables.filter(t => t.total).every(t => t.creator === `base.template.${key}`)
    ).toBe(true);
    expect(result.tables.filter(t => t.total)).toHaveLength(key === 'novel' ? 4 : 5);
    // 任务表带好依据、产出、前置三列并绑定角色，登记任务时直接填，不必再加列。
    const taskTable = result.tables.find(t => t.name === '任务.base');
    assert(taskTable);
    const taskLayout = readLayout(p.db, taskTable.id);
    const roles = taskBindings(p.db, p.projectId, taskTable.id, taskLayout)?.roles;
    expect([roles?.inputs?.label, roles?.outputs?.label, roles?.prerequisites?.label]).toEqual([
      '依据',
      '产出',
      '前置',
    ]);
    const byLabel = new Map(taskLayout.columns.map(c => [c.label, c]));
    expect(byLabel.get('依据')?.targetTagId).toBeUndefined();
    expect(byLabel.get('前置')?.targetTagId).toBe(taskLayout.tableTagId);
  }
);
it('rolls back all earlier template documents when a later table name is already used', async ({
  onTestFinished,
}) => {
  const p = await baseWorkspace();
  onTestFinished(async () => {
    await nextTurn(0);
    p.close();
  });
  p.context.workspaceService.renameNode(p.tableId, '章节.base');
  const names = () =>
    listWorkspaceDocumentIds(p.db, { projectId: p.projectId, nodeType: 'base' }).map(
      id => readWorkspaceDocumentIdentity(p.db, id)?.name
    );
  const before = names();
  expect(() => initializeTemplate(p.db, p.projectId, 'novel')).toThrow('章节');
  expect(names()).toEqual(before);
});

it('reports an exact field name collision in a template and rolls back the project tables', async () => {
  const p = await baseWorkspace();
  const original = catalog.templates;
  const first = original.novel[0];
  const spec = { ...first, fields: [...first.fields, first.fields[0]] };
  const definition = vi
    .spyOn(catalog, 'templates', 'get')
    .mockReturnValue({ ...original, novel: [spec] });
  try {
    const ids = () => listWorkspaceDocumentIds(p.db, { projectId: p.projectId, nodeType: 'base' });
    const before = ids();
    expect(() => initializeTemplate(p.db, p.projectId, 'novel')).toThrow(
      /人物 · 姓名.*name_conflict/
    );
    expect(ids()).toEqual(before);
  } finally {
    definition.mockRestore();
    await nextTurn(0);
    p.close();
  }
});

it('lets an agent register a novel chapter task with an outline document and a character card, then claim it with both inputs', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    initializeTemplate(p.db, p.projectId, 'novel');
    const tasks = 'workspace:/任务.base';
    // 任务命令按对话认领，这里模拟写手 Agent 在对话 base-test 里运行。
    const writer = {
      kind: 'run' as const,
      runId: 'run-writer',
      rootRunId: 'run-writer',
      parentRunId: null,
      toolCallId: null,
      conversationId: 'base-test',
    };
    const task = (argv: string[]) => p.command(['task', ...argv], undefined, 0, false, writer);
    // 新项目里没有示例任务可领，Agent 不会先领走一条假任务。
    expect(await task(['next', tasks])).toMatchObject({ task: null });
    const outline = p.context.workspaceService.createNode({
      type: 'document',
      name: '第一章章纲',
      projectId: p.projectId,
    });
    const hero = z
      .object({ rows: z.tuple([z.object({ rowId: z.string() })]) })
      .parse(await p.command(['read', 'rows', 'workspace:/人物.base'])).rows[0].rowId;
    // 试用里大纲 Agent 的写法：按列名登记，章纲文档和人物卡放进同一格依据，不再拆列。
    const added = z
      .object({ receipts: z.tuple([z.object({ id: z.string(), revision: z.number() })]) })
      .parse(
        await p.command(
          ['write', 'batch', tasks, '--file', p.locator],
          [
            {
              op: 'add',
              cells: {
                标题: '写第一章',
                依据: {
                  kind: 'relation',
                  targets: [
                    { kind: 'document', id: outline.id },
                    { kind: 'record', id: hero },
                  ],
                },
              },
            },
          ]
        )
      ).receipts[0];
    expect(await task(['next', tasks])).toMatchObject({ rowId: added.id });
    expect(await task(['claim', tasks, added.id, String(added.revision), 'start'])).toMatchObject({
      inputs: [
        { target: { kind: 'document', id: outline.id }, title: '第一章章纲' },
        { target: { kind: 'record', id: hero }, title: '主角', fields: { 姓名: '主角' } },
      ],
    });
  } finally {
    await nextTurn(0);
    await p.close();
  }
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { z } from 'zod';

function json(args: string[], env = process.env): unknown {
  return JSON.parse(execFileSync('pnpm', ['-s', ...args], { encoding: 'utf8', env }));
}

function main() {
  const [action, name, projectId, table, recycled] = process.argv.slice(2);
  assert(name, '传入步骤与独立探针名');
  const session = z
    .object({ state: z.literal('ready'), connectionFile: z.string() })
    .parse(json(['probe', 'status', '--name', name]));
  const env = { ...process.env, LINNYA_CLI_CONNECTION_FILE: session.connectionFile };
  const project =
    action === 'create'
      ? z
          .object({ project: z.object({ project_id: z.string() }) })
          .parse(json(['linnya:cli', 'projects', 'create', '表格冒烟'], env)).project.project_id
      : projectId;
  assert(project, '传入 create 输出的项目 ID');
  function tool(toolName: string, args: unknown) {
    const response = json(
      [
        'linnya:cli',
        'tools',
        'call',
        toolName,
        '--project',
        project,
        '--executor',
        'BaseSmoke',
        '--args-json',
        JSON.stringify(args),
      ],
      env
    );
    return z
      .object({ ok: z.literal(true), tool: z.object({ payload: z.object({ data: z.unknown() }) }) })
      .parse(response).tool.payload.data;
  }
  const documentId =
    action === 'create'
      ? z
          .object({ documentId: z.string() })
          .parse(tool('write_file', { locator: 'workspace:/验收.base', content: '' })).documentId
      : table;
  assert(documentId, '传入 create 输出的文档 ID');
  const file = 'conversation:/inputs/input.json';
  function command(argv: string[], input?: unknown) {
    const data = tool('plugin_cli', {
      plugin_id: 'base',
      argv,
      ...(input === undefined
        ? {}
        : { input_files: [{ name: 'input.json', text: JSON.stringify(input) }] }),
    });
    const { stdout } = z.object({ exit_code: z.literal(0), stdout: z.string() }).parse(data);
    return z.object({ ok: z.literal(true), result: z.unknown() }).parse(JSON.parse(stdout)).result;
  }
  if (action === 'create') {
    const field = (revision: number, spec: unknown) =>
      z
        .object({ columnId: z.string() })
        .parse(
          command(['structure', 'column-add', documentId, String(revision), '--file', file], spec)
        ).columnId;
    const text = field(0, { name: '品名', type: 'text' });
    const price = field(1, { name: '金额', type: 'number' });
    const status = field(2, {
      name: '阶段',
      type: 'select',
      options: [{ name: '待审' }, { name: '完成' }],
    });
    const layout = z
      .object({
        columns: z.array(
          z.object({
            columnId: z.string(),
            options: z.array(z.object({ id: z.string() })).optional(),
          })
        ),
      })
      .parse(command(['read', 'structure', documentId]));
    const options = layout.columns.find(col => col.columnId === status)?.options;
    assert(options && options.length === 2);
    for (const [index, id] of ['all', 'pending'].entries()) {
      const filtered = id === 'pending';
      command(['structure', 'view-add', documentId, String(3 + index), '--file', file], {
        id,
        name: filtered ? '待审 · 金额降序' : '全部',
        type: 'grid',
        visibleColumns: [text, price, status].map(columnId => ({ columnId, width: 160 })),
        filter: {
          match: 'all',
          conditions: filtered ? [{ field: status, op: 'eq', value: options[0].id }] : [],
        },
        order: {
          hasSort: filtered,
          sorts: filtered ? [{ columnId: price, direction: 'desc' }] : [],
        },
        group: null,
        rowHeight: 36,
      });
    }
    console.log(JSON.stringify({ projectId: project, documentId }));
    return;
  }
  const layout = z
    .object({
      revision: z.number(),
      columns: z.array(
        z.object({
          columnId: z.string(),
          label: z.string(),
          options: z.array(z.object({ id: z.string() })).optional(),
        })
      ),
    })
    .parse(command(['read', 'structure', documentId]));
  // 按列名取列：新建的空表首列是自带的“标题”，列位置不等于 create 建列的顺序。
  const columnNamed = (label: string) => {
    const column = layout.columns.find(c => c.label === label);
    assert(column, `表里缺少“${label}”列`);
    return column;
  };
  const [text, price, status] = ['品名', '金额', '阶段'].map(label => columnNamed(label).columnId);
  const options = columnNamed('阶段').options;
  assert(options?.length === 2);
  if (action === 'populate') {
    const rows = Array.from({ length: 200 }, (_, i) => ({
      op: 'add',
      cells: {
        [text]: `样品 ${String(i + 1).padStart(3, '0')}`,
        [price]: i + 1,
        [status]: options[(i + 1) % 2].id,
      },
    }));
    assert.deepEqual(
      command(['write', 'batch', documentId, '--mode', 'chunked', '--file', file], rows),
      { committed: 200, batches: 4 }
    );
    return;
  }
  if (action === 'hide' || action === 'show') {
    const visibleColumns = (action === 'hide' ? [text, price] : [text, price, status]).map(
      columnId => ({ columnId, width: 160 })
    );
    command(
      ['structure', 'view-update', documentId, 'all', String(layout.revision), '--file', file],
      { visibleColumns }
    );
    return;
  }
  const rowSchema = z.object({
    rowId: z.string(),
    version: z.number(),
    cells: z.record(z.string(), z.unknown()),
  });
  const { rows } = z
    .object({ rows: z.array(rowSchema) })
    .parse(command(['read', 'rows', documentId, '--view', 'all', '--limit', '200']));
  if (action === 'edit') {
    assert.equal(rows[0].cells[text], '页面已核验');
    command(['write', 'set', documentId, rows[0].rowId, String(rows[0].version), price, '701']);
    return;
  }
  if (action === 'delete') {
    // 从真实网格选区取稳定身份，夹具只代为执行当前网格尚未提供的回收动作。
    const ids = z
      .object({ value: z.array(z.string()) })
      .parse(
        json([
          'probe',
          'eval',
          `Array.from(new Set(Array.from(document.querySelectorAll('[role="gridcell"][aria-selected="true"]'), cell => cell.dataset.rowId)))`,
          '--name',
          name,
        ])
      ).value;
    const selected = rows.filter(row => ids.includes(row.rowId));
    assert.equal(selected.length, 3, '请在「全部」中选中样品 002 至 004');
    command(
      ['write', 'batch', documentId, '--mode', 'atomic', '--file', file],
      selected.map(row => ({ op: 'delete', rowId: row.rowId, revision: row.version }))
    );
    console.log(JSON.stringify({ recycled: selected[0].rowId }));
    return;
  }
  if (action === 'restore') {
    assert(recycled, '传入 delete 返回的回收行 ID');
    const row = rowSchema
      .extend({ inTrash: z.literal(true) })
      .parse(command(['read', 'row', documentId, recycled]));
    command(['write', 'restore', documentId, recycled, String(row.version)]);
    return;
  }
  if (action === 'verify') {
    assert.equal(rows.length, 198);
    assert.equal(rows[0].cells[text], '页面已核验');
    assert.equal(rows[0].cells[price], 701);
    assert.equal(rows[1].cells[text], '样品 002');
    const view = z
      .object({ view: z.object({ visibleColumns: z.array(z.object({ columnId: z.string() })) }) })
      .parse(command(['read', 'view', documentId, 'all']));
    assert.deepEqual(
      view.view.visibleColumns.map(c => c.columnId),
      [text, price, status]
    );
    console.log(JSON.stringify({ rows: rows.length, columns: 3, first: rows[0].cells }));
    return;
  }
  throw new Error('支持 create、populate、edit、hide、show、delete、restore、verify');
}
main();

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

const tagName = '交付验收';
function json(args: string[], env = process.env): unknown {
  return JSON.parse(execFileSync('pnpm', ['-s', ...args], { encoding: 'utf8', env }));
}

async function seed(directory: string) {
  // 克隆前只在全新的夹具目录准备一个宿主标签。表、字段与行随后都由运行中的 App 创建。
  mkdirSync(directory);
  mkdirSync(join(directory, 'workspace'));
  const { DatabaseService } = await import('src/electron-main/services/database');
  const { createHostSemanticLayer } = await import(
    'src/app-hosts/linnya/application/semantic-schema'
  );
  const service = new DatabaseService(join(directory, 'workspace', 'workspace.sqlite'));
  service.initialize();
  try {
    createHostSemanticLayer(service.getDb()).defineTag({ name: tagName });
  } finally {
    service.close();
  }
}

function populate(name: string) {
  const session = z
    .object({ state: z.literal('ready'), connectionFile: z.string() })
    .parse(json(['probe', 'status', '--name', name]));
  const env = { ...process.env, LINNYA_CLI_CONNECTION_FILE: session.connectionFile };
  const { project } = z
    .object({ project: z.object({ project_id: z.string() }) })
    .parse(json(['linnya:cli', 'projects', 'create', '表格冒烟'], env));
  function tool(toolName: string, args: unknown) {
    const response = json(
      [
        'linnya:cli',
        'tools',
        'call',
        toolName,
        '--project',
        project.project_id,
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
  const { documentId } = z
    .object({ documentId: z.string() })
    .parse(tool('write_file', { locator: 'workspace:/验收.base', content: '' }));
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
  const tags = z
    .array(z.object({ id: z.string(), name: z.string() }))
    .parse(command(['read', 'column-tags', documentId]));
  const tag = tags.find(t => t.name === tagName);
  assert(tag, '请克隆已准备标签的隔离夹具');
  const field = (revision: number, spec: unknown) =>
    z
      .object({ columnId: z.string() })
      .parse(
        command(['structure', 'column-add', documentId, String(revision), '--file', file], spec)
      ).columnId;
  const text = field(0, { name: '品名', type: 'text', tagId: tag.id });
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
      order: { hasSort: filtered, sorts: filtered ? [{ columnId: price, direction: 'desc' }] : [] },
      group: null,
      rowHeight: 36,
    });
  }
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
  console.log(JSON.stringify({ projectId: project.project_id, documentId, text, price, status }));
}

async function main() {
  const [action, target] = process.argv.slice(2);
  if (action === 'seed' && target) return seed(target);
  if (action === 'populate' && target) return populate(target);
  throw new Error('用法：baseDesktopSmoke.ts seed <新目录> 或 populate <已启动的隔离探针名>');
}
void main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

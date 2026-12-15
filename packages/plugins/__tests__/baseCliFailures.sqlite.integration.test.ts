import { expect, it } from 'vitest';
import { z } from 'zod';
import { attachProjectCli } from './fixtures/baseCli';
import { baseWorkspace } from './fixtures/baseProject';

const failure = z.object({ ok: z.literal(false), code: z.string(), message: z.string() });
const structure = z.object({
  revision: z.number(),
  columns: z.array(z.object({ columnId: z.string(), label: z.string().optional() })),
});

it('says why a layout revision was rejected and what to send instead', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    const add = (revision: string, name: string, exitCode = 0) =>
      p.command(
        ['structure', 'column-add', p.tableId, revision, '--file', p.locator],
        { name, type: 'text' },
        exitCode
      );
    await add('0', '备注');
    // 版本号比当前还新：不是别处改了表，而是调用方取错了数，不能叫它去刷新。
    expect(failure.parse(await add('9', '出处', 1))).toMatchObject({
      code: 'version_conflict',
      message: expect.stringContaining('提交的表格版本 9 比当前版本 1 还新'),
    });
    expect(failure.parse(await add('0', '出处', 1))).toMatchObject({
      code: 'version_conflict',
      message: expect.stringContaining('这次基于版本 0，当前版本 1'),
    });
  } finally {
    await p.close();
  }
});

it('explains bad arguments and spec files by parameter and position instead of printing zod output', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    const usage =
      '用法：linnya-base structure column-add TABLE 布局revision --file conversation:/column.json';
    const empty = failure.parse(
      await p.command(['structure', 'column-add', p.tableId, '', '--file', p.locator], {}, 2)
    );
    expect(empty).toMatchObject({ code: 'invalid_arguments' });
    expect(empty.message).toContain('第 2 个参数（空）：应为非负整数');
    expect(empty.message).toContain(usage);
    expect(empty.message).not.toContain('"code"');

    const csv = failure.parse(
      await p.command(
        ['csv', 'import', p.tableId, '--file', 'conversation:/a.csv', '--revision', '', '--key', 'k'],
        undefined,
        2
      )
    );
    expect(csv.message).toMatch(/^--revision（空）：应为非负整数\n用法：linnya-base csv import /u);
    const noFile = failure.parse(
      await p.command(['write', 'batch', p.tableId], undefined, 2)
    );
    expect(noFile.message).toMatch(/^缺少 --file\n/u);
    const json = failure.parse(
      await p.command(['write', 'set', p.tableId, 'row', '1', 'vendor', '{bad'], undefined, 2)
    );
    expect(json.message).toMatch(/^第 5 个参数（值）：不是合法的 JSON/u);

    // 规格文件的路径从文件根算起：选项数组第一项漏了 name。
    const { columnId } = z.object({ columnId: z.string() }).parse(
      await p.command(['structure', 'column-add', p.tableId, '0', '--file', p.locator], {
        name: '阶段',
        type: 'select',
        options: [{ name: '草稿' }],
      })
    );
    const options = failure.parse(
      await p.command(
        ['structure', 'column-options', p.tableId, columnId, '1', '--file', p.locator],
        [{ color: 'red' }],
        1
      )
    );
    expect(options).toEqual({
      ok: false,
      code: 'invalid_input',
      message: expect.stringMatching(
        /^文件 conversation:\/input\.json 的 \[0\]\.name：缺少或不是文字\n用法：linnya-base structure column-options /u
      ),
    });
  } finally {
    await p.close();
  }
});

it('names the current row version when a row write is stale', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    const { columnId } = z.object({ columnId: z.string() }).parse(
      await p.command(['structure', 'column-add', p.tableId, '0', '--file', p.locator], {
        name: '供应商',
        type: 'text',
      })
    );
    const added = z
      .object({ receipts: z.tuple([z.object({ id: z.string(), revision: z.number() })]) })
      .parse(await p.command(['write', 'add', p.tableId, '--file', p.locator], {}));
    const [{ id, revision }] = added.receipts;
    const stale = await p.command(
      ['write', 'set', p.tableId, id, String(revision + 5), columnId, '"甲"'],
      undefined,
      1
    );
    expect(stale).toMatchObject({
      code: 'revision_conflict',
      message: `行 ${id} 已被改过，当前版本 ${revision}；请重新读取这一行，确认内容后用当前版本重写。`,
      failure: { kind: 'revision_conflict', id, currentRevision: revision },
    });
  } finally {
    await p.close();
  }
});

it('adds several columns from one spec file in one transaction and one layout revision', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    const add = (revision: string, input: unknown, exitCode = 0) =>
      p.command(
        ['structure', 'column-add', p.tableId, revision, '--file', p.locator],
        input,
        exitCode
      );
    const before = structure.parse(await p.command(['read', 'structure', p.tableId]));
    const created = z
      .object({
        revision: z.number(),
        columns: z.array(z.object({ columnId: z.string(), name: z.string() })),
      })
      .parse(
        await add(String(before.revision), [
          { name: '篇幅', type: 'number' },
          { name: '截稿', type: 'date' },
          { name: '栏目', type: 'select', options: [{ name: '科技' }, { name: '生活' }] },
        ])
      );
    expect(created.revision).toBe(before.revision + 1);
    expect(created.columns.map(c => c.name)).toEqual(['篇幅', '截稿', '栏目']);
    const after = structure.parse(await p.command(['read', 'structure', p.tableId]));
    expect(after.columns.slice(-3)).toEqual(
      created.columns.map(c => expect.objectContaining({ columnId: c.columnId, label: c.name }))
    );

    // 第二列和已有列重名：整批不建，版本不动，说明指出是哪一列。
    const rejected = failure.parse(
      await add(
        String(after.revision),
        [
          { name: '字数', type: 'number' },
          { name: '篇幅', type: 'text' },
        ],
        1
      )
    );
    expect(rejected).toMatchObject({
      code: 'name_conflict',
      message: expect.stringMatching(/^第 2 列「篇幅」：/u),
    });
    const unchanged = structure.parse(await p.command(['read', 'structure', p.tableId]));
    expect(unchanged).toEqual(after);
    const invalid = failure.parse(await add(String(after.revision), [{ name: '空' }, {}], 1));
    expect(invalid.message).toMatch(/^文件 conversation:\/input\.json 的 \[0\]\.type：/u);
    expect(failure.parse(await add(String(after.revision), [], 1)).message).toMatch(
      /^文件 conversation:\/input\.json：至少 1 项/u
    );
  } finally {
    await p.close();
  }
});

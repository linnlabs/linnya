import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DataEntryRequestSchema, type DataEntryRequest } from '@app/schemas';
import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createIngestFixture } from '../../../backend/features/ingest/__tests__/ingestFixture';

const GUIDE = fileURLToPath(new URL('../../../../resources/skills/base-tables/SKILL.md', import.meta.url));

afterEach(() => {
  vi.restoreAllMocks();
});

/** Agent 会照抄指南里的脚本骨架，所以从指南取出原文运行，只填它要求填的三处。 */
async function readGuideScript(targetId: string, ruleId: string) {
  const code = /```js\n([\s\S]*?)```/u.exec(await readFile(GUIDE, 'utf8'))?.[1];
  const fill = (text: string, from: string, to: string) => {
    expect(text.split(from), `指南里应有一处 ${from}`).toHaveLength(2);
    return text.replace(from, () => to);
  };
  return [
    ['表ID', targetId],
    ['规则ID', ruleId],
    ['async function readRows() {}', `async function readRows() {
      if (process.argv[2] === 'broken') throw new Error('第 2 页没有取到');
      return JSON.parse(process.argv[2]);
    }`],
  ].reduce((text, [from, to]) => fill(text, from, to), code ?? '');
}

it('指南里的录入脚本：自己运行只输出行，由 Linnya 启动时提交，丢了答复能查回执，失败写出原因', async ({ onTestFinished }) => {
  const fx = await createIngestFixture();
  onTestFinished(fx.close);
  const saved = await fx.cli(['ingest', 'rule-save', fx.tableId, '--file', fx.locator], {
    input: { name: '库存同步', sourceId: 'erp', mode: 'upsert', matchField: '订单号', writableFields: ['订单号', '金额'] },
  });
  const { ruleId } = z.object({ ruleId: z.string() }).parse(saved);
  const directory = await mkdtemp(path.join(tmpdir(), 'linnya-ingest-guide-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const script = path.join(directory, 'sync.mjs');
  await writeFile(script, await readGuideScript(fx.tableId, ruleId));

  const requests: DataEntryRequest[] = [];
  let loseCommitReply = false;
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += String(chunk);
    expect(request.headers.authorization).toBe('Bearer run-token');
    const entry = DataEntryRequestSchema.parse(JSON.parse(body));
    requests.push(entry);
    const result = fx.plugin.pluginCli?.receiveBatch?.(entry, {
      projectId: fx.projectId, signal: new AbortController().signal, hostContext: { databaseService: { getDb: () => fx.db } },
    });
    if (entry.action === 'commit' && loseCommitReply) request.socket.destroy();
    else response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  });
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  onTestFinished(() => { server.close(); });
  const { port } = z.object({ port: z.number() }).parse(server.address());

  const run = (rows: unknown, entry: Record<string, string> = {
    LINNYA_DATA_ENTRY_URL: `http://127.0.0.1:${port}/v1/data-entry`, LINNYA_DATA_ENTRY_TOKEN: 'run-token',
  }) => new Promise<{ code: unknown; stdout: string; stderr: string }>(resolve => {
    execFile(process.execPath, [script, typeof rows === 'string' ? rows : JSON.stringify(rows)], { env: entry },
      (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout: stdout.trim(), stderr: stderr.trim() }));
  });
  const first = [{ 订单号: '001', 金额: 0 }, { 订单号: '002', 金额: 12 }];

  expect(await run(first, {})).toEqual({ code: 0, stdout: JSON.stringify(first), stderr: '' });
  expect(requests).toEqual([]);
  expect(await run(first)).toMatchObject({ code: 1, stdout: '', stderr: expect.stringContaining('规则') });
  expect(fx.readAllRows()).toHaveLength(0);

  await fx.cli(['ingest', 'rule-enable', fx.tableId, ruleId]);
  expect(await run(first)).toEqual({ code: 0, stdout: '新增 2 行，更新 0 行，未变 0 行', stderr: '' });
  requests.length = 0;
  loseCommitReply = true;
  expect(await run([{ 订单号: '001', 金额: 5 }, first[1]])).toEqual({ code: 0, stdout: '新增 0 行，更新 1 行，未变 1 行', stderr: '' });
  expect(requests.map(({ action, batchId }) => [action, batchId === requests[0].batchId])).toEqual([['commit', true], ['receipt', true]]);
  expect(fx.readAllRows().map(row => [row.values[fx.fields.code.id], row.values[fx.fields.price.id]])).toEqual([['001', 5], ['002', 12]]);

  requests.length = 0;
  expect(await run('broken')).toEqual({ code: 1, stdout: '', stderr: '第 2 页没有取到' });
  expect(requests).toEqual([]);
  expect(await run(first, { LINNYA_DATA_ENTRY_URL: 'http://127.0.0.1:1/v1/data-entry', LINNYA_DATA_ENTRY_TOKEN: 'x' }))
    .toMatchObject({ code: 1, stderr: expect.stringMatching(/^fetch failed：/u) });
});

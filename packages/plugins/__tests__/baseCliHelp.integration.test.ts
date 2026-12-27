import { expect, it } from 'vitest';
import { attachProjectCli } from './fixtures/baseCli';
import { baseWorkspace } from './fixtures/baseProject';

it('lets callers go from a short command list to the exact usage returned for invalid arguments', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await baseWorkspace());
  onTestFinished(p.close);
  const overview = await p.command(['--help']);
  expect(overview).toContain('write upsert');
  expect(overview).toContain('task return');
  expect(overview).not.toContain('ambiguous_match');
  const group = await p.command(['write', '--help']);
  expect(group).toContain('write batch');
  expect(group).not.toContain('task return');
  const args = ['write', 'upsert'];
  const help = await p.command([...args, '--help']);
  expect(help).toContain('--idempotency-key');
  expect(help).toContain('ambiguous_match');
  expect(help).toContain('changedCount');
  expect(help).not.toContain('write batch');
  expect(help).not.toContain('column-add');
  const invalid = await p.command(args, undefined, 2);
  expect(invalid).toMatchObject({ message: expect.stringContaining(String(help).split('\n')[0]) });
  const next = await p.command(['task', 'next', '--help']);
  expect(next).toContain('blocked');
  expect(next).not.toContain('task list TABLE');
  expect(await p.command(['task', 'return', '--help'])).toContain('退回意见');
  // 问用法时写在前面、写在参数后面、只写一半都行。
  expect(await p.command(['write', 'upsert', p.tableId, '--file', 'rows.json', '--help'])).toBe(help);
  expect(await p.command(['read', 'rows', '-h', '--help'])).toContain('--group-key');
});

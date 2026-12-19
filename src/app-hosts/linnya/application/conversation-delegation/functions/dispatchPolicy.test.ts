import { expect, it } from 'vitest';
import type { ForegroundFact } from '../definitions/dispatch';
import { continuationBlock } from './dispatchPolicy';

it('同因只补救一次，服务端请求编号变化不重置预算，权限拒绝没有重试机会', () => {
  const run: ForegroundFact = {
    id: 'first',
    status: 'failed',
    updated: 100,
    paused: null,
    reason: null,
    interaction: null,
    errorCode: 'llm.request_timeout',
    errorMessage: 'Timeout for request 1',
    denied: 0,
  };
  expect(continuationBlock([run], false)).toBeNull();
  const retry = { ...run, id: 'retry', errorMessage: 'Timeout for request 2' };
  expect(continuationBlock([retry, run], false)).toContain('Timeout for request 2');
  expect(continuationBlock([{ ...retry, errorCode: 'storage.full' }, run], false)).toBeNull();
  expect(
    continuationBlock([{ ...retry, errorCode: 'command.permission_denied' }], false)
  ).toContain('User action');
});

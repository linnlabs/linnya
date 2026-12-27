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
    cancelReason: null,
    interaction: null,
    unanswered: 0,
    errorCode: 'llm.request_timeout',
    errorMessage: 'Timeout for request 1',
    denied: 0,
    userInput: 0,
  };
  const lead = { waitingApproval: false, userAnswered: false, userSpoke: false };
  expect(continuationBlock([run], lead)).toBeNull();
  const retry = { ...run, id: 'retry', errorMessage: 'Timeout for request 2' };
  expect(continuationBlock([retry, run], lead)).toContain('Timeout for request 2');
  expect(continuationBlock([{ ...retry, errorCode: 'storage.full' }, run], lead)).toBeNull();
  expect(continuationBlock([{ ...retry, errorCode: 'command.permission_denied' }], lead)).toContain(
    'Permission was denied'
  );
});

it('主控停掉等用户回答的一轮不算失败，问题原文相同也不占补救次数', () => {
  const asked: ForegroundFact = {
    id: 'asked',
    status: 'cancelled',
    updated: 100,
    paused: 100,
    reason: 'Which chapter?',
    cancelReason: 'delegation_stop',
    interaction: 'question',
    unanswered: 1,
    errorCode: 'RUN_CANCELLED',
    errorMessage: null,
    denied: 0,
    userInput: 0,
  };
  expect(
    continuationBlock([{ ...asked, id: 'again' }, asked], {
      waitingApproval: false,
      userAnswered: false,
      userSpoke: false,
    })
  ).toBeNull();
});

it('用户停下这一轮后又在主控对话里表态就放行，等他本人处理和命令结果不明的除外', () => {
  const run: ForegroundFact = {
    id: 'stopped',
    status: 'paused',
    updated: 100,
    paused: 100,
    reason: 'user_pause',
    cancelReason: null,
    interaction: null,
    unanswered: 0,
    errorCode: null,
    errorMessage: null,
    denied: 0,
    userInput: 0,
  };
  const block = (fact: ForegroundFact, userSpoke: boolean, waitingApproval = false) =>
    continuationBlock([fact, { ...fact, id: 'before' }], { waitingApproval, userAnswered: false, userSpoke });
  const failed = { ...run, status: 'failed' as const, paused: null, reason: null, errorCode: 'llm.request_timeout' };
  for (const fact of [
    run,
    { ...run, status: 'cancelled' as const, cancelReason: 'user_stop' },
    { ...run, status: 'completed' as const, reason: null, denied: 1 },
    failed,
  ]) {
    expect(block(fact, false)).toContain('user says so in this conversation');
    expect(block(fact, true)).toBeNull();
  }
  expect(block({ ...run, reason: 'tool_reconciliation_required' }, true)).toContain('check the result');
  expect(block({ ...run, status: 'awaiting_user' }, true)).toContain('Waiting for the user');
  expect(block({ ...run, status: 'running', paused: null }, true, true)).toContain('Waiting for the user');
});

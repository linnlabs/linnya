import { describe, expect, it, vi } from 'vitest';
import type { ConversationControlDecision } from '@app/schemas';
import { LinnyaCliError, type ConversationControlClient } from '../definitions/cli';
import { createClient } from './conversationClient.fixture';
import { runCli } from './runCli';

const OPEN: ConversationControlDecision = {
  id: 'dec_1', project_id: 'project-1', title: '首页改版方向', status: 'open', replaced_by: null, answer: null,
};
const ANSWERED: ConversationControlDecision = {
  ...OPEN, status: 'answered',
  answer: { option: { id: 'story', label: '叙事版', detail: null }, note: '保留旧标题', answered_at: 10 },
};
const offline = (code: 'app_not_running' | 'stale_connection' | 'transport_failure') => new LinnyaCliError(code, 'App is closed', true);

/** 每一步是一次读取或一次重新连接的结果。 */
function app(steps: readonly (ConversationControlDecision | LinnyaCliError)[]) {
  const queue = [...steps];
  const next = () => {
    const step = queue.shift();
    if (!step) throw new Error('No more steps');
    if (step instanceof Error) throw step;
    return step;
  };
  const execute: ConversationControlClient['execute'] = async request => {
    expect(request).toMatchObject({ command: 'decisions', action: 'read_external', id: 'dec_1' });
    return { schema_version: 1, ok: true, command: 'decisions', action: 'read_external', decision: next() };
  };
  const connect = vi.fn(async () => {
    if (queue[0] instanceof LinnyaCliError && queue[0].code === 'app_not_running') next();
    return createClient(execute);
  });
  return { connect, remaining: () => queue.length };
}

async function wait(host: ReturnType<typeof app>) {
  let stdout = '';
  let stderr = '';
  const code = await runCli(['decisions', 'wait', 'dec_1'], {
    connection: host, sleep: async () => {},
    io: { write: text => { stdout += text; }, writeError: text => { stderr += text; } },
  });
  return { code, stdout, stderr };
}

describe('linnya decisions wait', () => {
  it('答复之前不输出也不结束；答复后只输出一次所选方案和补充说明', async () => {
    const host = app([OPEN, OPEN, ANSWERED]);
    const result = await wait(host);
    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(JSON.parse(result.stdout)).toMatchObject({ decision: ANSWERED });
    expect(host.connect).toHaveBeenCalledTimes(1);
  });

  it('等待期间 App 退出、几次连不上、再重开，换用新连接继续等到答复', async () => {
    const host = app([OPEN, offline('stale_connection'), offline('app_not_running'), offline('app_not_running'),
      OPEN, offline('transport_failure'), ANSWERED]);
    expect(await wait(host)).toMatchObject({ code: 0, stderr: '' });
    expect(host.connect).toHaveBeenCalledTimes(5);
  });

  it('卡片撤回或被替换时结束等待，以非零退出，让后续命令不会当成已有决定', async () => {
    for (const closed of [{ ...OPEN, status: 'withdrawn' as const }, { ...OPEN, status: 'replaced' as const, replaced_by: 'dec_2' }]) {
      const result = await wait(app([OPEN, closed]));
      expect(result.code).toBe(6);
      expect(JSON.parse(result.stdout)).toMatchObject({ decision: closed });
    }
  });

  it('一开始就连不上、编号不对时当场报错；等待中卡片随对话删除也不再等', async () => {
    const missing = new LinnyaCliError('invalid_request', 'No decision card dec_1', false, 'decisions');
    for (const [steps, code] of [[[offline('app_not_running'), OPEN], 3], [[missing, OPEN], 2], [[OPEN, missing, OPEN], 2]] as const) {
      const host = app(steps);
      expect(await wait(host)).toMatchObject({ code, stdout: '' });
      expect(host.remaining()).toBe(1);
    }
  });
});

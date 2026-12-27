import assert from 'node:assert/strict';
import { acceptance } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';

const json = JSON.stringify;

/** 定时任务界面验收共用的操作：真实点击、等待条件，以及只作断言依据的定时任务接口读取。 */
export function scheduledTasksProbe(name, evidence) {
  const test = acceptance(`${name}-${process.pid}`, { evidence });
  const { run } = test;
  const evaluate = async code => (await run('eval', `(async()=>{${code}})()`)).value;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function clickNamed(role, name, within, timeoutMs = 10_000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const { entries } = await run('snapshot', '--json', '--role', role, '--max-lines', '200', ...(within ? ['--within', within] : []));
      const targets = entries.filter(entry => (name instanceof RegExp ? name.test(entry.name) : entry.name === name));
      if (targets.length === 1) return run('click', targets[0].ref);
      if (Date.now() > deadline) {
        evidence.json(`missing-${name}-${role}`, (await run('snapshot', '--json', '--max-lines', '200')).entries);
        assert.equal(targets.length, 1, `${role}: ${name} (${targets.length})`);
      }
      await sleep(250);
    }
  }
  async function until(read, ready, label, timeoutMs = 30_000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = await read();
      if (ready(value)) return value;
      assert.ok(Date.now() < deadline, `timed out: ${label} (${json(value).slice(0, 400)})`);
      await sleep(250);
    }
  }
  const api = (method, request) => evaluate(`return window.electronAPI.scheduledTasks[${json(method)}](${request === undefined ? '' : json(request)});`);
  const listTasks = async () => {
    const result = await api('list', {});
    return result.data ?? result;
  };
  /** 打开任务列表；已经停在某个任务的详情时，点侧栏同样回到列表。 */
  async function openScheduledTasks() {
    const { entries } = await run('snapshot', '--json', '--role', 'button', '--max-lines', '80', '--within', 'aside');
    const back = entries.find(entry => entry.name === '返回');
    if (back) await run('click', back.ref);
    // 有未看的结果时，按钮名里带数字。
    await clickNamed('button', /^定时任务/u, 'aside');
    await run('wait', '--text', '新建任务', '--timeout', '30000');
  }
  return { ...test, evaluate, sleep, clickNamed, until, api, listTasks, openScheduledTasks };
}

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';
import { scheduledTasksProbe } from './scheduledTasksProbe.mjs';

/**
 * 本地命令任务的状态与提示：隔离探针里真实点击新建、暂停、立即运行、批准与拒绝，
 * 核对开关、耗时、运行权限和失败提示。脚本由本场景写进隔离实例的工作目录，不访问网络。
 * 每项先走完操作再断言，一项不对时其余项照常检查，最后一起报告。
 */
const evidence = createEvidence('scheduled-command', { files: [
  'scripts/e2e/scheduled-tasks/command.acceptance.mjs',
  'scripts/e2e/scheduled-tasks/scheduledTasksProbe.mjs',
] });
const EDITOR = '.scheduled-task-editor';
const READ_ONLY = '只读脚本';
const HOLDING = '占用名额的脚本';
const FAILING = '失败脚本';
const APPROVAL_WAIT_MS = 20_000;
let failed;

const probe = scheduledTasksProbe('scheduled-command', evidence);
const { run, evaluate, clickNamed, until, api, listTasks, openScheduledTasks, sleep } = probe;

async function check(name, action) {
  try {
    await evidence.check(name, action);
  } catch (error) {
    failed ??= error;
    if (!(error instanceof assert.AssertionError)) throw error;
  }
}

async function createCommandTask({ name, entry, readOnly = false, timeoutSeconds }) {
  await openScheduledTasks();
  await clickNamed('button', '新建任务', 'main');
  await run('wait', '--text', '新建定时任务', '--timeout', '30000');
  await clickNamed('radio', '运行本地命令', EDITOR);
  for (const [label, value] of [['名称', name], ['程序', 'node'], ['入口（可选）', entry]]) {
    await clickNamed('textbox', label, EDITOR);
    await run('type', value);
  }
  if (timeoutSeconds !== undefined) {
    await run('click', '--selector', '[data-testid="scheduled-task-command-details-toggle"]');
    await run('click', '--selector', '[data-testid="scheduled-task-command-timeout"]');
    await run('press', 'Meta+A');
    await run('type', String(timeoutSeconds));
  }
  if (readOnly) {
    await clickNamed('button', '命令权限', EDITOR);
    await run('click', 'text=只读');
  }
  await clickNamed('button', '创建', '.modal-overlay');
  const { tasks } = await until(listTasks, result => result.tasks?.some(task => task.name === name), `${name} created`);
  await run('wait', '--selector', '[data-testid="scheduled-task-detail"]', '--timeout', '15000');
  return tasks.find(task => task.name === name);
}

const readTask = async name => (await listTasks()).tasks.find(task => task.name === name);
const untilState = (name, state) => until(() => readTask(name), task => task?.state === state, `${name} ${state}`);
const settled = (name, runId) => until(() => readTask(name),
  task => task?.last_run?.id !== runId && !['queued', 'running', 'awaiting_approval'].includes(task?.last_run?.status), `${name} settled`);

async function openTask(name) {
  await openScheduledTasks();
  await clickNamed('button', new RegExp(`^${name}`, 'u'), 'main');
  await run('wait', '--selector', '[data-testid="scheduled-task-detail"]', '--timeout', '15000');
}
const runNow = () => run('click', '--selector', '[data-testid="scheduled-task-run-now"]');
const text = testId => evaluate(`return document.querySelector('[data-testid="${testId}"]')?.innerText.trim() ?? null;`);
const detailSwitch = () => evaluate('return document.querySelector(\'.scheduled-task-detail input[aria-label="已启用"]\').checked;');

/** 列表里这个任务的开关：指到这一行才露出来，截图前先把指针移过去。 */
async function listSwitch(name) {
  await openScheduledTasks();
  await run('hover', `text=${name}`);
  await run('shot', '--selector', '.scheduled-task-group');
  return evaluate(`return document.querySelector('input[aria-label="启用“${name}”"]').checked;`);
}

/** 提示几秒后就收起，从现在起记下出现过的每一条。 */
const recordNotices = () => evaluate(`window.__noticeRecorder?.observer.disconnect();
  const texts = [];
  const seen = new WeakSet();
  const read = () => {
    for (const node of document.querySelectorAll('.global-notifications .notification-bar')) {
      if (seen.has(node)) continue;
      seen.add(node);
      texts.push(node.querySelector('.notification-content').textContent.trim());
    }
  };
  const observer = new MutationObserver(read);
  observer.observe(document.body, { childList: true, subtree: true });
  window.__noticeRecorder = { observer, texts };`);
const notices = () => evaluate('return window.__noticeRecorder.texts;');

try {
  await run('up', '--size', '1440x1000', '--no-build', '--scheduled-tasks', '--scheduled-tasks-timezone', 'Asia/Shanghai');
  const readOnly = await createCommandTask({ name: READ_ONLY, entry: 'quick.mjs', readOnly: true });
  await createCommandTask({ name: HOLDING, entry: 'hold.mjs' });
  const directory = readOnly.command.cwd;
  const script = (file, source) => writeFileSync(join(directory, file), source);
  script('quick.mjs', "console.log('done');\n");
  // 占住唯一的名额，直到验收放行。
  script('hold.mjs', "import { existsSync } from 'node:fs';\nwhile (!existsSync('release')) await new Promise(resolve => setTimeout(resolve, 50));\n");
  await openScheduledTasks();
  await clickNamed('button', '同时最多运行', 'main');
  await run('click', 'text=1 个');
  await until(listTasks, result => result.settings.max_concurrent_runs === 1, 'one run at a time');

  await check('已暂停的任务点“立即运行”：运行、排队、等待批准期间，列表和详情的开关都是关，批准后跑完仍是暂停', async () => {
    const switches = {};
    const observe = async (name, state) => {
      await untilState(name, state);
      switches[`${state}：列表`] = await listSwitch(name);
      await openTask(name);
      switches[`${state}：详情`] = await detailSwitch();
      await run('shot', '--selector', '.scheduled-task-detail');
    };
    for (const name of [HOLDING, READ_ONLY]) {
      await openTask(name);
      await run('click', '--selector', '.scheduled-task-detail .switch-control');
      await untilState(name, 'paused');
      await runNow();
      await observe(name, name === HOLDING ? 'running' : 'queued');
    }
    script('release', '');
    await observe(READ_ONLY, 'awaiting_approval');
    evidence.json('switches-while-running', switches);
    await untilState(HOLDING, 'paused');
    assert.deepEqual(switches, Object.fromEntries(Object.keys(switches).map(key => [key, false])));
  });

  await check('等待批准 20 秒后允许：耗时只算脚本运行，权限写明原为只读、本次放宽到标准，任务仍是只读', async () => {
    await openTask(READ_ONLY);
    assert.equal(await text('scheduled-command-duration'), '—', '等待批准时还没有耗时');
    await sleep(APPROVAL_WAIT_MS);
    await run('click', '--selector', '[data-testid="scheduled-task-banner-allow-once"]');
    const task = await untilState(READ_ONLY, 'paused');
    await until(() => text('scheduled-command-process-pill'), value => value === '进程已正常退出（退出码 0）', 'result shown');
    await run('shot', '--selector', '.scheduled-task-detail');
    const shown = { duration: await text('scheduled-command-duration'), permission: await text('scheduled-command-permission') };
    const milliseconds = task.last_run.ended_at - task.last_run.started_at;
    evidence.json('approved-run', { shown, milliseconds, run: task.last_run, task_permission: task.permission_level });
    assert.ok(milliseconds < APPROVAL_WAIT_MS / 2, `耗时 ${milliseconds} 毫秒，不应包含等待批准的 20 秒`);
    assert.match(shown.duration, /^(不到 1|\d(\.\d)?) 秒$/u);
    assert.equal(shown.permission, '标准（原为只读，经批准仅本次放宽）');
    assert.equal(task.permission_level, 'read_only');
  });

  await check('用户点“拒绝”：不再提示未完成，记录写明是自己拒绝的且不写耗时；连续 3 次照常自动暂停并提示', async () => {
    await openTask(READ_ONLY);
    await run('click', '--selector', '.scheduled-task-detail .switch-control');
    await untilState(READ_ONLY, 'scheduled');
    await recordNotices();
    for (let count = 1; count <= 3; count++) {
      await runNow();
      await untilState(READ_ONLY, 'awaiting_approval');
      await run('click', '--selector', '[data-testid="scheduled-task-banner-reject"]');
      await until(() => readTask(READ_ONLY), task => task?.consecutive_failures === count, `rejection ${count} counted`);
    }
    const task = await untilState(READ_ONLY, 'paused_after_failures');
    await run('wait', '--text', '已自动暂停', '--timeout', '10000');
    await run('shot');
    const shown = { pill: await text('scheduled-command-process-pill'), notice: await text('scheduled-command-result-notice'),
      duration: await text('scheduled-command-duration'), notices: await notices() };
    evidence.json('rejected-runs', { shown, run: task.last_run });
    assert.deepEqual(shown.notices.filter(item => item.includes('未完成')), [], '自己拒绝的运行不用再提示');
    assert.ok(shown.notices.some(item => item.includes(READ_ONLY) && item.includes('自动暂停')), JSON.stringify(shown.notices));
    assert.equal(shown.pill, '你已拒绝此次运行');
    assert.match(shown.notice, /本地命令未执行/u);
    assert.equal(shown.duration, '—');
  });

  await check('没完成的运行直接提示原因：入口脚本不可用、退出码、崩溃、超时', async () => {
    await createCommandTask({ name: FAILING, entry: 'fail.mjs', timeoutSeconds: 2 });
    const cases = [
      [null, '入口脚本不可用'],
      ["console.error('缺少热度'); process.exit(3);\n", '进程退出码 3'],
      // 成功一次，免得连续失败先触发自动暂停。
      ["console.log('ok');\n", null],
      ["process.kill(process.pid, 'SIGSEGV'); setInterval(() => {}, 1000);\n", '进程异常终止（SIGSEGV）'],
      ['setInterval(() => {}, 1000);\n', '执行超时'],
    ];
    const shown = {};
    for (const [source, cause] of cases) {
      if (source !== null) script('fail.mjs', source);
      const previous = (await readTask(FAILING)).last_run?.id;
      await recordNotices();
      await runNow();
      await settled(FAILING, previous);
      if (cause === null) continue;
      shown[cause] = (await until(notices, list => list.some(item => item.includes('未完成')), `notice for ${cause}`)).at(-1);
      await run('shot');
    }
    evidence.json('failure-notices', shown);
    assert.deepEqual(shown, Object.fromEntries(cases.flatMap(([, cause]) => cause === null ? []
      : [[cause, `定时任务“${FAILING}”未完成：${cause}。`]])));
  });

  evidence.json('runs', await Promise.all((await listTasks()).tasks.map(async task => ({
    name: task.name, state: task.state, runs: (await api('runs', { task_id: task.id, limit: 20 })).runs,
  }))));
} catch (error) {
  failed ??= error;
  if (!(error instanceof assert.AssertionError)) evidence.error(error);
} finally {
  try { evidence.json('teardown', await probe.finish({ clean: !failed })); }
  catch (error) { failed ??= error; evidence.error(error); }
  console.log(JSON.stringify(evidence.finish()));
}
if (failed) throw failed;

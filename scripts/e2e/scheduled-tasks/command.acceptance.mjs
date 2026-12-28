import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { repoRoot } from '../../development/features/desktop-probe/definitions/probeContract.mjs';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';
import { scheduledTasksProbe } from './scheduledTasksProbe.mjs';

/**
 * 本地命令任务的状态与提示：隔离探针里真实点击新建、暂停、立即运行、批准与拒绝，
 * 核对开关、耗时、运行权限和失败提示。另用公开的 linnya 命令行扮演外部 Agent，新建并修改一个任务，由界面启用。
 * 脚本由本场景写进隔离实例的工作目录，不访问网络。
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
const EXTERNAL = '外部建的脚本';
const APPROVAL_WAIT_MS = 20_000;
let failed;
/** 脚本该放的位置。没绑定文件夹的项目，用户也只能从保存提示里知道。 */
let directory;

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

const script = (file, source) => writeFileSync(join(directory, file), source);
const save = () => clickNamed('button', '创建', '.modal-overlay');

async function createCommandTask({ name, entry, source, readOnly = false, timeoutSeconds }) {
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
  if (directory === undefined) {
    await save();
    const refusal = await until(() => evaluate("return document.querySelector('.scheduled-task-editor__save-error')?.innerText ?? null;"),
      Boolean, 'the form says where the script belongs');
    await run('shot', '--selector', '.modal-overlay');
    evidence.json('missing-script', refusal);
    const [, missing] = refusal.match(/^保存失败：没有找到可读取的脚本 (.+?)。请把脚本放到这里/u);
    assert.ok(missing.endsWith(`/${entry}`), missing);
    directory = dirname(missing);
  }
  script(entry, source);
  await save();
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
const detailSwitch = () => evaluate('return document.querySelector(\'.scheduled-task-detail__switch input[type="checkbox"]\').checked;');

/** 列表里这个任务的开关：指到这一行才露出来，截图前先把指针移过去。 */
async function listSwitch(name) {
  await openScheduledTasks();
  await run('hover', `text=${name}`);
  await run('shot', '--selector', '.scheduled-task-group');
  return evaluate(`return document.querySelector('input[aria-label="启用“${name}”"]').checked;`);
}

/** 以任务信息卡的左右外边为 0，量下面两块的外框、各列起点和右侧文字。 */
const alignment = () => evaluate(`const card = document.querySelector('.scheduled-task-brief').getBoundingClientRect();
  const edges = selector => [...document.querySelectorAll(selector)].map(node => node.getBoundingClientRect())
    .map(rect => [Math.round(rect.left - card.left), Math.round(card.right - rect.right)]);
  const starts = selector => edges(selector).map(([left]) => left);
  const row = '.scheduled-task-run.is-selected';
  return {
    frames: [row, '.scheduled-command-card'].flatMap(edges),
    facts: starts('.scheduled-task-brief__facts dt').slice(0, 3),
    result: starts('.scheduled-command-card dt').slice(0, 3),
    row: starts(row + ' .scheduled-task-run__time, ' + row + ' .scheduled-task-run__result'),
    ends: [row + ' .scheduled-task-run__tokens', '.scheduled-command-card .scheduled-command-pill'].flatMap(edges).map(([, right]) => right),
  };`);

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

/** 项目命令成功时输出 JSON，拒绝执行时通过 stderr 给出原始说明和退出码。 */
async function outside(connectionFile, ...args) {
  const env = { ...process.env, LINNYA_CLI_CONNECTION_FILE: connectionFile };
  try {
    const { stdout } = await promisify(execFile)('pnpm', ['-s', 'linnya:cli', ...args], { cwd: repoRoot, env, timeout: 60_000 });
    return { code: 0, json: JSON.parse(stdout) };
  } catch (error) {
    if (typeof error.code !== 'number') throw error;
    return { code: error.code, stderr: error.stderr };
  }
}

try {
  const { connectionFile } = await run('up', '--size', '1440x1000', '--no-build', '--scheduled-tasks', '--scheduled-tasks-timezone', 'Asia/Shanghai');
  const { project_id: projectId, command } = await createCommandTask({ name: READ_ONLY, entry: 'quick.mjs', readOnly: true, source: "console.log('done');\n" });
  assert.equal(command.cwd, directory);
  await createCommandTask({ name: HOLDING, entry: 'hold.mjs',
    // 占住唯一的名额，直到验收放行。
    source: "import { existsSync } from 'node:fs';\nwhile (!existsSync('release')) await new Promise(resolve => setTimeout(resolve, 50));\n" });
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
    const layout = await alignment();
    evidence.json('approved-run', { shown, milliseconds, run: task.last_run, task_permission: task.permission_level, layout });
    assert.ok(milliseconds < APPROVAL_WAIT_MS / 2, `耗时 ${milliseconds} 毫秒，不应包含等待批准的 20 秒`);
    assert.match(shown.duration, /^(不到 1|\d(\.\d)?) 秒$/u);
    assert.equal(shown.permission, '标准（原为只读，经批准仅本次放宽）');
    assert.equal(task.permission_level, 'read_only');
    assert.deepEqual(layout.frames, [[0, 0], [0, 0]], '运行记录和结果卡与任务信息卡左右齐平');
    assert.deepEqual([layout.result, layout.row], [layout.facts, layout.facts.slice(0, 2)], '三块的列起点一致');
    assert.deepEqual(layout.ends, [layout.facts[0], layout.facts[0]], '右侧文字与左侧留同样的边距');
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
    await createCommandTask({ name: FAILING, entry: 'fail.mjs', timeoutSeconds: 2, source: '' });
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
      if (source === null) rmSync(join(directory, 'fail.mjs'));
      else script('fail.mjs', source);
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

  await check('外部终端新建的任务：提示并列为待启用，用户启用前跑不起来，启用后按计划运行；改了运行内容又要重新启用', async () => {
    const schedules = (...args) => outside(connectionFile, 'schedules', ...args, '--project', projectId);
    assert.deepEqual((await schedules('folder')).json, { path: directory, source: 'linnya' });
    script('external.mjs', "console.log('done');\n");
    await openScheduledTasks();
    await recordNotices();
    const created = await schedules('create', '--name', EXTERNAL, '--cron', '*/5 * * * *', '--entry', 'external.mjs');
    assert.equal(created.code, 0, JSON.stringify(created));
    const { id } = created.json;
    const early = await schedules('run-now', id);
    const notice = `外部 Agent 新建或修改了定时任务“${EXTERNAL}”，启用后才会按计划运行。`;
    await until(notices, list => list.includes(notice), 'user is told');
    await run('shot');
    // 指到这一行时状态会换成开关，先读文字。
    const listed = { first: await text('scheduled-task-row'), on: await listSwitch(EXTERNAL) };
    await openTask(EXTERNAL);
    const banner = await text('scheduled-task-banner');
    await run('shot', '--selector', '.scheduled-task-detail');
    await clickNamed('button', '启用', '[data-testid="scheduled-task-banner"]');
    const { next_run_at: next } = await untilState(EXTERNAL, 'scheduled');
    // 拨到计划时刻前几秒，等定时器自己到点。
    await run('scheduled-clock', '--clock', `offset:+${Math.max(0, Math.floor((next - Date.now()) / 1000) - 5)}s`);
    const runs = await until(async () => (await schedules('runs', id)).json.runs, list => list[0]?.status === 'completed', 'scheduled run', 90_000);
    await run('scheduled-clock', '--clock', 'system');
    const renamed = await schedules('update', id, '--name', `${EXTERNAL}（改名）`);
    const changed = await schedules('update', id, '--arg=华东');
    const resumed = await schedules('resume', id);
    evidence.json('external-task', { created, early, listed, banner, runs, renamed, changed, resumed });
    assert.equal(created.json.state, 'awaiting_enable');
    assert.deepEqual([early.code, resumed.code], [9, 9]);
    for (const refusal of [early, resumed]) assert.match(refusal.stderr, /^user_only:/mu);
    assert.equal(listed.on, false);
    assert.match(listed.first, new RegExp(`^${EXTERNAL}[\\s\\S]*待启用`, 'u'));
    assert.match(banner, /外部 Agent 新建或修改了此任务/u);
    assert.deepEqual([runs.length, runs[0].trigger, runs[0].command_result.exit_code], [1, 'schedule', 0]);
    assert.deepEqual([renamed.json.state, changed.json.state], ['scheduled', 'awaiting_enable']);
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

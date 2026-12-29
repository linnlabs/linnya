import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { repoRoot } from '../../development/features/desktop-probe/definitions/probeContract.mjs';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';
import { scheduledTasksProbe } from './scheduledTasksProbe.mjs';

const evidence = createEvidence('folder-inbox', { files: [
  'scripts/e2e/scheduled-tasks/folder.acceptance.mjs', 'scripts/e2e/scheduled-tasks/scheduledTasksProbe.mjs',
] });
const probe = scheduledTasksProbe('folder-inbox', evidence);
const { run, evaluate, until, clickNamed, listTasks, openScheduledTasks, sleep } = probe;
const root = mkdtempSync(join(tmpdir(), 'project-intake-'));
const input = join(root, '资料');
const name = '整理新增资料';
let failure;
try {
  mkdirSync(input);
  // 只登记合成文件名。脚本每次重新核对目录，重跑沿用同一标识，不在来源目录写输出。
  writeFileSync(join(root, 'intake.mjs'), `
    import { readdirSync } from 'node:fs';
    const names = readdirSync('.').filter(name => name.endsWith('.txt'));
    const entries = names.map(title => ({ source: '样品资料', account: '采购组', external_id: title, title }));
    const result = await fetch(process.env.LINNYA_INBOX_URL, {
      method: 'POST', headers: { authorization: 'Bearer ' + process.env.LINNYA_INBOX_TOKEN,
        'content-type': 'application/json' }, body: JSON.stringify({ entries }),
    });
    if (!result.ok || (await result.json()).results.some(row => row.status === 'rejected')) process.exitCode = 1;
  `);
  const { connectionFile } = await run('up', '--size', '1440x980', '--window', 'hidden', '--scheduled-tasks');
  async function cli(...args) {
    const env = { ...process.env, LINNYA_CLI_CONNECTION_FILE: connectionFile };
    const { stdout } = await promisify(execFile)('pnpm', ['-s', 'linnya:cli', ...args], { cwd: repoRoot, env, timeout: 60_000 });
    return JSON.parse(stdout);
  }
  const project = (await cli('projects')).projects[0].project_id;
  const folder = await evaluate(`return window.electronAPI['workspace:update-project'](${JSON.stringify({
    projectId: project, description: '样品核对', localFolder: root,
  })});`);
  assert.equal(folder.success, true, JSON.stringify(folder));
  const schedules = (...args) => cli('schedules', ...args, '--project', project);
  const created = await schedules('create', '--name', name, '--cron', '0 3 * * *',
    '--entry', '../intake.mjs', '--cwd', '资料', '--permission', 'standard', '--watch-folder', 'on');
  assert.equal(created.enabled, false);
  assert.equal(created.watch_folder, true);
  const task = async () => (await listTasks()).tasks.find(row => row.id === created.id);
  await openScheduledTasks();
  await clickNamed('button', new RegExp('^' + name, 'u'), 'main');
  await clickNamed('button', '启用', '[data-testid="scheduled-task-banner"]');
  await until(task, row => row.watch_status === 'watching', 'watching after confirmation');
  const start = Date.now();
  for (let index = 0; index < 50; index++) writeFileSync(join(input, `样品-${index}.txt`), 'sample');
  for (let index = 0; index < 30; index++) writeFileSync(join(input, '样品-0.txt'), String(index));
  const result = await until(task, row => ['completed', 'failed'].includes(row.last_run?.status), 'folder run');
  assert.equal(result.last_run.status, 'completed', JSON.stringify(result.last_run));
  assert.equal(result.last_run.trigger, 'folder_change');
  const list = () => evaluate(`return window.electronAPI.inbox.list({project_id:${JSON.stringify(project)},limit:100});`);
  const page = await list();
  assert.equal(page.pending_count, 50);
  assert.equal(new Set(page.items.map(row => row.external_id)).size, 50);
  const confirmedMs = Math.max(...page.items.map(row => row.received_at)) - start;
  await probe.screen('folder-detail');
  await run('click', '--selector', '[data-testid="scheduled-task-watch-toggle"]');
  const regular = await until(task, row => !row.watch_folder, 'disable only the watch');
  assert.equal(regular.enabled, true);
  assert.equal(regular.next_run_at, result.next_run_at);
  await run('click', '--selector', '.scheduled-task-detail .switch-control');
  await until(task, row => !row.enabled, 'pause regular schedule');
  writeFileSync(join(input, '暂停后.txt'), 'no run');
  await sleep(2000);
  const history = await schedules('runs', created.id);
  assert.equal(history.runs.length, 1);
  assert.equal((await list()).pending_count, 50);
  evidence.json('folder-trigger', { confirmedMs, records: page.pending_count, runs: history.runs });
  await run('click', '--selector', 'aside button[aria-label="打开项目"]');
  await run('wait', '--selector', '[data-testid="sidebar-project-needs"]');
  await run('click', '--selector', '[data-testid="sidebar-project-needs"]');
  const rows = () => evaluate("return [...document.querySelectorAll('[data-incoming-item-id]')].map(row => row.dataset.incomingItemId);");
  const firstPage = await until(rows, ids => ids.length > 0, 'first incoming page');
  assert.ok(firstPage.length < 50);
  await run('click', '--selector', '[data-overview-load-more]');
  const expanded = await until(rows, ids => ids.length === 50, 'load remaining items');
  assert.deepEqual(new Set(expanded), new Set(page.items.map(item => item.id)));
  await run('click', '--selector', `[data-incoming-item-id="${expanded[49]}"]`);
  await run('wait', '--selector', '[data-testid=inbox-detail-pane]');
  await probe.screen('folder-inbox');
} catch (error) {
  failure = error;
  evidence.error(error);
} finally {
  try { evidence.json('teardown', await probe.finish({ clean: !failure })); }
  catch (error) { failure ??= error; evidence.error(error); }
  rmSync(root, { force: true, recursive: true });
  console.log(JSON.stringify(evidence.finish()));
}
if (failure) throw failure;

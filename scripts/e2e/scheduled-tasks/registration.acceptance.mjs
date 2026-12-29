import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';
import { scheduledTasksProbe } from './scheduledTasksProbe.mjs';
import { terminal } from './inboxTerminal.mjs';

const evidence = createEvidence('inbox-registration', { files: [
  'scripts/e2e/scheduled-tasks/registration.acceptance.mjs',
  'scripts/e2e/scheduled-tasks/inboxTerminal.mjs',
  'scripts/e2e/scheduled-tasks/scheduledTasksProbe.mjs',
] });
const probe = scheduledTasksProbe('inbox-registration', evidence);
const { run, evaluate, until } = probe;
const directory = await mkdtemp(join(tmpdir(), 'inbox-registration-'));
let failed;
try {
  const { connectionFile } = await run('up', '--size', '1440x980', '--window', 'hidden', '--scheduled-tasks');
  const cli = terminal(connectionFile);
  const project = (await cli(['projects', 'create', '春季采购'])).project.project_id;
  const write = (locator, content) => cli(['tools', 'call', 'write_file', '--project', project,
    '--args-json', JSON.stringify({ locator, content })]);
  const path = 'workspace:/样品登记.base';
  const conversation = (await write(path, '')).conversation_id;
  const command = async (...args) => {
    const response = await cli([...args, '--conversation', conversation]);
    return args[0] === 'base' ? response.result : response;
  };
  const structure = await command('base', 'read', 'structure', path);
  const target = structure.table ?? structure.tableId ?? structure.containerId ?? structure.nodeId ?? structure.id;
  assert.ok(target);
  const payload = join(directory, 'rule.json');
  await writeFile(payload, JSON.stringify({ name: '登记样品', sourceId: 'mail', mode: 'insert_only', writableFields: ['标题'] }));
  const { ruleId } = await command('base', 'ingest', 'rule-save', target, '--file', payload);
  await command('base', 'ingest', 'rule-enable', target, ruleId);
  const entry = { source: 'mail', account: 'orders', external_id: 'sample', title: '茶具样品报价' };
  const receive = (...items) => cli(['inbox', 'receive', '--project', project], items);
  const sample = (await receive(entry)).results[0].id;
  const spec = { name: '新报价登记', source: entry.source, account: entry.account,
    plugin_id: 'base', target_id: target, rule_id: ruleId, mappings: [{ from: 'title', to: '标题' }] };
  const draft = await command('inbox', 'propose', JSON.stringify(spec));
  assert.equal(draft.rule.state, 'draft');
  const manage = fields => evaluate(`return window.electronAPI.inbox.automation(${JSON.stringify({ project_id: project, ...fields })});`);
  const click = selector => run('click', '--selector', selector);
  const wait = selector => run('wait', '--selector', selector, '--timeout', '12000');
  await probe.openScheduledTasks();
  await wait('[data-testid=inbox-registration-project-select] button');
  await click('[data-testid=inbox-registration-project-select] button');
  await probe.clickNamed('option', /春季采购/u);
  await wait('[data-testid=inbox-registration-rule-preview]');
  await click('[data-testid=inbox-registration-rule-preview]');
  await wait('[data-testid=inbox-registration-preview-sample-select] button');
  await click('[data-testid=inbox-registration-preview-sample-select] button');
  await probe.clickNamed('option', /茶具样品报价/u);
  await click('[data-testid=inbox-registration-run-preview]');
  await wait('[data-testid=inbox-registration-preview-result]');
  assert.equal((await manage({ action: 'list', item_id: sample })).jobs.length, 0);
  await run('shot');
  await click('[data-testid=inbox-registration-enable-checkbox]');
  await probe.clickNamed('button', '确认启用');
  await wait('[data-testid=inbox-registration-rule-pause]');
  const enabled = (await manage({ action: 'list' })).rules.find(rule => rule.id === draft.rule.id);
  assert.equal(enabled.state, 'enabled');
  const next = { ...entry, external_id: 'order', title: '青瓷茶杯报价' };
  const result = await receive(next, next, { ...next, external_id: 'out', direction: 'outgoing' });
  assert.deepEqual(result.results.map(row => row.status), ['created', 'duplicate', 'created']);
  const item_id = result.results[0].id;
  const { jobs } = await until(() => manage({ action: 'list', item_id }), page => page.jobs[0]?.state === 'committed', 'receipt');
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].result.createdCount, 1);
  const history = await command('inbox', 'registrations', item_id);
  assert.deepEqual(history.jobs, jobs);
  const table = await command('base', 'read', 'rows', target);
  assert.match(JSON.stringify(table), /青瓷茶杯报价/u);
  assert.doesNotMatch(JSON.stringify(table), /茶具样品报价/u);
  await wait(`[data-testid="inbox-registration-work-${jobs[0].id}"]`);
  await run('shot');
  await command('inbox', 'pause', enabled.id, String(enabled.version));
  await receive({ ...entry, external_id: 'paused' });
  assert.equal((await manage({ action: 'list' })).jobs.length, 1);
  await click('[data-testid=inbox-registration-open-original]');
  await wait('[data-testid=inbox-registration-trace]');
  const trace = await evaluate("return document.querySelector('[data-testid=inbox-registration-trace]').innerText;");
  assert.ok(trace.includes('新报价登记') && trace.includes(jobs[0].id), trace);
  assert.equal((await manage({ action: 'list', item_id })).jobs[0].attempt, 1);
  await run('shot');
  // 重开同一个合成工作区，确认工作和原件仍关联到原批次。重复投递不重建工作。
  const restarted = await run('restart', '--window', 'hidden', '--scheduled-tasks');
  const duplicate = await terminal(restarted.connectionFile)(['inbox', 'receive', '--project', project], next);
  assert.deepEqual(duplicate.results, [{ status: 'duplicate', id: item_id }]);
  assert.deepEqual((await manage({ action: 'list', item_id })).jobs, jobs);
  evidence.json('receipt', { item_id, jobs, restarted: true });
} catch (error) {
  failed = error;
  evidence.error(error);
} finally {
  await rm(directory, { recursive: true });
  try { evidence.json('teardown', await probe.finish({ clean: !failed })); }
  catch (error) { failed ??= error; evidence.error(error); }
  console.log(JSON.stringify(evidence.finish()));
}
if (failed) throw failed;

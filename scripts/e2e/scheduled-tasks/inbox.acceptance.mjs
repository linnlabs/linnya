import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { repoRoot } from '../../development/features/desktop-probe/definitions/probeContract.mjs';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';
import { startChatFixture } from './chatFixture.mjs';
import { scheduledTasksProbe } from './scheduledTasksProbe.mjs';

const evidence = createEvidence('project-inbox', { files: [
  'scripts/e2e/scheduled-tasks/inbox.acceptance.mjs',
  'scripts/e2e/scheduled-tasks/chatFixture.mjs',
  'scripts/e2e/scheduled-tasks/scheduledTasksProbe.mjs',
] });
const probe = scheduledTasksProbe('project-inbox', evidence);
const { run, evaluate, until } = probe;
const json = JSON.stringify;
const inputs = [];
const fixture = await startChatFixture(messages => inputs.push(json(messages)));

function terminal(connectionFile) {
  return (args, input, exit = 0) => new Promise((resolve, reject) => {
    const env = { ...process.env, LINNYA_CLI_CONNECTION_FILE: connectionFile };
    const child = execFile('pnpm', ['-s', 'linnya:cli', ...args], { cwd: repoRoot, env, timeout: 60_000 },
      (error, stdout, stderr) => {
        try {
          assert.equal(error?.code ?? 0, exit, stderr);
          resolve(JSON.parse(stdout));
        } catch (failure) { reject(failure); }
      });
    child.stdin.end(input ? json(input) : '');
  });
}

async function addModel() {
  const config = { provider_name: 'Inbox fixture', api_format: 'openai_compatible', base_url: fixture.url,
    api_key: fixture.apiKey, endpoint_model_id: 'scheduled-fixture', display_name: 'Inbox fixture',
    context_window_tokens: 64000, max_output_tokens: 4096, supports_image_input: false };
  return evaluate(`const session=await window.electronAPI.invoke('api:get-port');
    const response=await fetch('http://127.0.0.1:'+session.port+'/api/v1/custom-api-onboarding/models',{
      method:'POST',headers:{'X-API-Token':session.token,'content-type':'application/json'},body:${json(json(config))}});
    const body=await response.json();if(!response.ok)throw new Error(JSON.stringify(body));return body.model_id;`);
}

let failed;
try {
  const { connectionFile } = await run('up', '--size', '1440x980', '--window', 'hidden', '--scheduled-tasks');
  const cli = terminal(connectionFile);
  const project = (await cli(['projects'])).projects[0].project_id;
  const inbox = (method, fields = {}) => evaluate(
    `return window.electronAPI.inbox.${method}(${json({ project_id: project, ...fields })});`);
  const receive = ['inbox', 'receive', '--project', project];
  const first = { source: '团队邮箱', account: '采购组', external_id: 'quote-a', title: '首批样品报价',
    summary: '样品周三送达。EXTERNAL_DATA_SENTINEL', sender: '海滨工坊' };
  const sent = { ...first, external_id: 'quote-b', direction: 'outgoing', sender: '采购组', summary: '已回复交期。' };
  const before = await cli(['list', '--project', project]);
  const { results } = await cli(receive, [first, first, { ...first, url: 'file:///private' }, sent], 2);
  assert.deepEqual(results.map(row => row.status), ['created', 'duplicate', 'rejected', 'created']);
  assert.equal(results[0].id, results[1].id);
  assert.notEqual(results[0].id, results[3].id);
  assert.deepEqual(await cli(['list', '--project', project]), before);
  assert.equal((await inbox('list')).pending_count, 2);
  assert.equal(inputs.length, 0);
  const id = results[0].id;
  const model = await addModel();
  const send = (text, conversation) => cli(['send', text, '--project', project, '--model', model,
    ...(conversation ? ['--conversation', conversation] : [])]);
  const waitForRun = async response => {
    const { conversation_id, run_id } = response.receipt;
    await until(() => cli(['status', conversation_id, '--run', run_id]), value => value.run.status === 'completed', 'model reply');
    return conversation_id;
  };
  const conversation = await waitForRun(await send('准备整理报价'));
  assert.ok(!inputs.some(body => body.includes(id)));
  const delivery = () => inbox('list', { item_id: id }).then(page => page.items[0].delivery);
  await inbox('update', { action: 'deliver', item_id: id, conversation_id: conversation });
  assert.equal(await delivery(), 'pending');
  await waitForRun(await send('仅确认收到引用', conversation));
  assert.equal(await delivery(), 'delivered');
  assert.ok(inputs.some(body => body.includes(id)));
  assert.ok(!inputs.some(body => body.includes('EXTERNAL_DATA_SENTINEL')));
  // 打开和处理是两次独立操作，重复投递不重新打开。
  await inbox('update', { action: 'read', item_id: id });
  assert.equal((await inbox('list')).pending_count, 2);
  await cli(['inbox', 'handle', id, '--conversation', conversation]);
  assert.equal((await cli(receive, first)).results[0].status, 'duplicate');
  assert.equal((await inbox('list')).pending_count, 1);
  assert.equal((await inbox('list', { status: 'handled' })).items[0].id, id);
  // 真实推送可能比写入响应更早到达。连续点击恢复和处理，检查两次状态写入都能完成。
  const click = selector => run('click', '--selector', selector);
  const count = pending => until(() => inbox('list'), page => page.pending_count === pending, 'pending count');
  await click('aside button[aria-label="打开项目"]');
  await click('[data-testid="sidebar-project-inbox"]');
  await run('click', 'text=已处理');
  await click('.project-inbox-row:first-child');
  await click('[data-testid="inbox-action-reopen"]');
  await count(2);
  await run('click', 'text=待处理');
  await click('.project-inbox-row:first-child');
  await click('[data-testid="inbox-action-handle"]');
  await count(1);
  for (const muted of [true, false]) {
    await click('[data-testid="inbox-settings-mute"]');
    await until(() => inbox('list'), page => page.settings.muted === muted, 'mute');
  }
  // 真机前台提示必须可点回项目。外部标题只属于收件箱，不能泄露到提醒。
  await run('press', 'Escape');
  await until(() => evaluate('return !document.querySelector(\'[data-testid="project-inbox-modal"]\');'),
    Boolean, 'inbox closed');
  const beforeNotice = inputs.length;
  const batch = Array.from({ length: 10 }, (_, index) => ({
    ...first, notify: true, external_id: `sample-${index}`, title: `本季样品报价 ${index}`,
  }));
  const received = await cli(receive, batch);
  assert.equal(received.results.filter(row => row.status === 'created').length, 10);
  const notice = await until(() => evaluate(
    "return document.querySelector('.global-notifications .notification-content')?.innerText ?? '';"),
    text => text.includes('10 条新来件'), 'grouped project notice', 8_000);
  assert.ok(!notice.includes('本季样品报价'));
  await click('.global-notifications .notification-bar button:first-of-type');
  const visible = await until(() => evaluate(
    "return [...document.querySelectorAll('.project-inbox-row')].filter(row => row.innerText.includes('本季样品报价')).length;"),
    size => size === 10, 'open grouped notice');
  await count(11);
  assert.equal(inputs.length, beforeNotice);
  evidence.json('notice', { notice, visible });
  assert.deepEqual(fixture.errors, []);
  evidence.json('receipt', { results, delivery: await delivery(), modelRequests: inputs.length });
} catch (error) {
  failed = error;
  evidence.error(error);
} finally {
  await fixture.stop();
  try { evidence.json('teardown', await probe.finish({ clean: !failed })); }
  catch (error) { failed ??= error; evidence.error(error); }
  console.log(JSON.stringify(evidence.finish()));
}
if (failed) throw failed;

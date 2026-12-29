import assert from 'node:assert/strict';
import { terminal } from './inboxTerminal.mjs';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';
import { startChatFixture } from './chatFixture.mjs';
import { scheduledTasksProbe } from './scheduledTasksProbe.mjs';

const evidence = createEvidence('project-inbox', { files: [
  'scripts/e2e/scheduled-tasks/inbox.acceptance.mjs',
  'scripts/e2e/scheduled-tasks/inboxTerminal.mjs',
  'scripts/e2e/scheduled-tasks/chatFixture.mjs',
  'scripts/e2e/scheduled-tasks/scheduledTasksProbe.mjs',
] });
const probe = scheduledTasksProbe('project-inbox', evidence);
const { run, evaluate, until } = probe;
const json = JSON.stringify;
const inputs = [];
const fixture = await startChatFixture(messages => inputs.push(json(messages)));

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
  await click('[data-testid="sidebar-project-needs"]');
  await run('wait', '--selector', '.workbench-header', '--timeout', '15000');
  const tab = name => probe.clickNamed('tab', name, '.workbench-header');
  const rows = () => evaluate("return [...document.querySelectorAll('[data-incoming-item-id]')].map(row => row.dataset.incomingItemId);");
  const rowCount = size => until(rows, values => values.length === size, 'overview rows');
  const select = async (name, option) => {
    await click('[data-testid="workbench-filter-' + name + '"] button');
    await probe.clickNamed('option', option);
  };
  const open = async item => {
    await click(`[data-incoming-item-id="${item}"]`);
    await run('wait', '--selector', '[data-testid=inbox-detail-pane]');
  };
  await rowCount(1);
  await select('type', '来件');
  await select('status', '已处理');
  await rowCount(1);
  await open(id);
  await click('[data-testid="inbox-action-reopen"]');
  await count(2);
  await select('status', '待处理');
  await rowCount(2);
  await open(results[3].id);
  await click('[data-testid="inbox-detail-open-settings"]');
  for (const muted of [true, false]) {
    await click('[data-testid="inbox-settings-mute"]');
    await until(() => inbox('list'), page => page.settings.muted === muted, 'mute');
  }
  await run('press', 'Escape');
  await click('[data-testid="inbox-action-handle"]');
  await count(1);
  // 前台已在本项目的来件列表时不应重复打扰，切到进展再检查项目提醒。
  await tab(/^项目/u);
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
    "return [...document.querySelectorAll('[data-incoming-item-id]')].filter(row => row.innerText.includes('本季样品报价')).length;"),
    size => size === 10, 'open grouped notice');
  await count(11);
  assert.equal(inputs.length, beforeNotice);
  evidence.json('notice', { notice, visible });

  // 两个项目收到相同的外部编号。总览只聚合，所有动作回到各自原件。
  await run('press', 'Escape');
  const other = (await cli(['projects', 'create', '展览筹备'])).project.project_id;
  const conversations = () => cli(['list', '--project', other]);
  const initial = await conversations();
  const original = () => inbox('list', { item_id: id }).then(page => page.items[0]);
  const beforeOther = await original();
  // 用桌面文档接口登记进展，避免用 CLI 工具会话伪造工作记录。
  await evaluate(`
    const projectId = ${json(other)};
    const doc = await window.electronAPI['workspace:create-document']({
      projectId, name:'布展进度', markdown:'已完成展位初选，等待确认样品运输时间。'
    });
    if (!doc.success) throw new Error('create progress document');
    const session = await window.electronAPI.invoke('api:get-port');
    const response = await fetch('http://127.0.0.1:'+session.port+'/api/v1/workbench/projects/'+projectId+'/progress-document',{
      method:'PUT',headers:{'X-API-Token':session.token,'content-type':'application/json'},
      body:JSON.stringify({document_node_id:doc.data.documentId})
    });
    if (!response.ok) throw new Error('designate progress document');
    return true;`);
  await tab(/^项目/u);
  await run('wait', '--selector', '.workbench-project');
  await until(() => evaluate("return document.querySelector('main').innerText;"), text => text.includes('展览筹备'), 'project progress');
  await tab(/^等你处理/u);
  const header = () => evaluate("return document.querySelector('.workbench-header')?.innerText;");
  assert.doesNotMatch(await header(), /收件箱/u);
  if (await evaluate("return Boolean(document.querySelector('[data-testid=workbench-filter-clear]'));")) {
    await click('[data-testid=workbench-filter-clear]');
  }
  await rowCount(11);
  const { results: [copy] } = await cli(['inbox', 'receive', '--project', other], first);
  assert.notEqual(copy.id, id);
  assert.equal((await rowCount(12))[0], copy.id);
  await until(header, text => /等你处理\s*12/u.test(text), 'live pending total');
  await run('shot');
  await select('project', /展览筹备/u);
  assert.deepEqual(await rowCount(1), [copy.id]);
  const otherPage = () => inbox('list', { project_id: other });
  assert.equal((await otherPage()).unread_count, 1);
  await open(copy.id);
  await until(otherPage, page => page.unread_count === 0, 'selected original read');
  assert.equal((await otherPage()).pending_count, 1);
  // 阅读期间新来件不能挤走正在处理的原件。用户选择显示更新后，仍定位到同一条。
  const { results: [extra] } = await cli(['inbox', 'receive', '--project', other],
    { ...first, external_id: 'display-stand', title: '展台布置说明' });
  await run('wait', '--selector', '[data-testid=workbench-apply-updates]');
  assert.deepEqual(await rows(), [copy.id]);
  await run('shot');
  await click('[data-testid=workbench-apply-updates]');
  assert.deepEqual(await rowCount(2), [extra.id, copy.id]);
  assert.equal(await evaluate("return document.querySelector('[data-testid=inbox-detail-title]').innerText.trim();"), first.title);
  await click('[data-testid=inbox-action-handle]');
  assert.deepEqual(await rowCount(1), [extra.id]);
  await until(header, text => /等你处理\s*12/u.test(text), 'updated total');
  await select('type', '来件');
  await select('status', '已处理');
  assert.deepEqual(await rowCount(1), [copy.id]);
  await open(copy.id);
  await click('[data-testid=inbox-action-reopen]');
  await rowCount(0);
  await select('status', '全部');
  assert.deepEqual(await rowCount(2), [extra.id, copy.id]);
  assert.equal((await otherPage()).pending_count, 2);
  assert.deepEqual(await original(), beforeOther);
  assert.deepEqual(await conversations(), initial);
  assert.equal(inputs.length, beforeNotice);
  evidence.json('overview', { first: id, second: copy.id, header: await header() });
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

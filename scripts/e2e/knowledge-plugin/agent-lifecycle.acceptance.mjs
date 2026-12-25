import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { observeTree, readProcessTable, sameProcess } from '../../development/features/desktop-probe/infrastructure/processTree.mjs';
import { acceptance } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';
import { startDeterministicOpenAiChatServer } from '../shell-tool/harness/deterministicOpenAiChatServer.mjs';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';
import { installCompatibilitySkill, verifyPluginCompatibility, verifySkillCompatibility } from './interruptedSearchCompatibility.fixture.mjs';
import { openCitationUsingKeyboard, verifyInterruptedSearchRetry } from './interruptedSearchRetry.fixture.mjs';
import { installKnowledgeForScenario } from './knowledgeStore.fixture.mjs';
import { startCustomCapabilityProtocolServer } from '../../../src/app-hosts/linnya/application/custom-api-onboarding/__tests__/fixtures/customCapabilityProtocolServer.ts';

// 在模型已经收到旧工具清单、还没返回工具调用时卡住 HTTP；不替换 Agent、工具或插件运行时。
process.env.LINNYA_PLUGIN_RENDERER_BUNDLE = 'disk';
const evidence = createEvidence('knowledge-agent-lifecycle', { files: [
  'scripts/e2e/knowledge-plugin/agent-lifecycle.acceptance.mjs',
  'scripts/e2e/knowledge-plugin/interruptedSearchRetry.fixture.mjs',
  'scripts/e2e/knowledge-plugin/interruptedSearchCompatibility.fixture.mjs',
  'scripts/e2e/knowledge-plugin/retryCatalog.fixture.mjs',
  'scripts/e2e/plugin-remote/publishNewerDevPluginVersion.mjs',
  'scripts/e2e/shell-tool/harness/deterministicOpenAiChatServer.mjs',
  'src/app-hosts/linnya/application/custom-api-onboarding/__tests__/fixtures/customCapabilityProtocolServer.ts',
] });
const cases = [
  { id: 'disable', operation: 'disable' },
  { id: 'disable-between', operation: 'disable', priorSearch: true },
  { id: 'uninstall', operation: 'uninstall' },
  { id: 'uninstall-delete', operation: 'uninstall-delete' },
];
const toolName = 'knowledge_search';
const unavailable = '知识库当前不可用，本次调用未执行';
const busy = '请等待正在进行的工具调用结束';
const searchCall = (id, hold) => ({ kind: 'tool_call', id, name: toolName, arguments: { kind: 'fixed', value: { query: 'apple orchard' } }, ...(hold ? { hold } : {}) });
const plans = Object.fromEntries(cases.flatMap(({ id, priorSearch }) => [
  [id, [
    ...(priorSearch ? [searchCall(`${id}-first`)] : []),
    searchCall(`${id}-old`, 'before-call'),
    { kind: 'assistant_text', id: `${id}-continue`, content: `continued-${id}`,
      expectToolObservation: { id: `${id}-old`, includes: unavailable } },
  ]],
  [`${id}-new`, [{ kind: 'assistant_text', id: `${id}-new`, content: `new-turn-${id}` }]],
]));
plans['in-flight'] = [
  searchCall('active-search'),
  { kind: 'assistant_text', id: 'active-search-finished', content: 'active-search-finished', citeToolResult: 'active-search' },
];
const compareRetry = process.argv.includes('--retry-policy');
plans.recovery = [
  searchCall('first'), { ...searchCall('second', 'before-second-search'), ...(compareRetry ? { citeToolResult: 'first' } : {}) },
  { kind: 'assistant_text', id: 'resumed', content: 'recovery-completed', citeToolResult: 'second' },
];
if (compareRetry) {
  plans.recovery.push(...['cli-resumed', 'original-resumed'].map(id => ({ ...plans.recovery.at(-1), id })));
  plans['retry-catalog'] = ['revoked', 'granted'].map(id => ({ kind: 'assistant_text', id, content: 'catalog observed' }));
}
plans['deep-model-inheritance'] = [
  { kind: 'tool_call', id: 'deep-search', name: toolName,
    arguments: { kind: 'fixed', value: { query: 'no matching document', deep_search: true } } },
  { kind: 'tool_call', id: 'deep-search-assembly', name: 'assemble_documents',
    arguments: { kind: 'fixed', value: { query: 'no matching document', selected_blocks: [] } } },
  { kind: 'assistant_text', id: 'deep-search-finished', content: 'deep-search-finished' },
];
for (const id of ['never-installed', 'reinstalled']) {
  plans[id] = [{ kind: 'assistant_text', id, content: `ready-${id}` }];
}
const server = await startDeterministicOpenAiChatServer({ sessions: plans });
const embeddingFixture = await startCustomCapabilityProtocolServer();
const test = acceptance(`knowledge-agent-lifecycle-${process.pid}`, { evidence });
const { run } = test;
const json = JSON.stringify;
const evaluate = async code => (await run('eval', `(async()=>{${code}})()`)).value;
const sidebar = '.sidebar-entry:has(svg[data-icon="library"])';
const toggle = '.switch-control:has(input[aria-label="知识库 启用状态"])';

async function uiRef(label, role = 'button', within) {
  const { entries } = await run('snapshot', '--json', '--role', role, '--max-lines', '180', ...(within ? ['--within', within] : []));
  const found = entries.filter(entry => entry.role === role && (typeof label === 'string' ? entry.name === label : label.test(entry.name)));
  assert.equal(found.length, 1, `${role} ${label}: ${json(entries)}`);
  return found[0].ref;
}

async function until(read, accepts, label, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await read();
    if (accepts(last)) return last;
    await delay(100);
  }
  assert.fail(`${label}: ${json(last)}`);
}

async function selectModel(name) {
  await run('click', await uiRef(/^选择选项(?::|$)/, 'button', '.ai-assistant-input'));
  const panel = '.select-options[role="listbox"]';
  const option = await uiRef(name, 'option', panel);
  const scrollDelta = await evaluate(`const panel=document.querySelector(${json(panel)});const option=[...panel.querySelectorAll('button.select-option')].find(item=>item.textContent.trim()===${json(name)});const bounds=panel.getBoundingClientRect();const rect=option.getBoundingClientRect();return rect.top<bounds.top||rect.bottom>bounds.bottom?Math.round(rect.top-bounds.top-bounds.height/2):0;`);
  if (scrollDelta) await run('scroll', '--selector', panel, `--dy=${scrollDelta}`);
  await run('click', option);
}

async function send(text) {
  const editor = '.ai-assistant-input .ProseMirror[contenteditable="true"]';
  await run('click', '--selector', editor);
  await run('type', text);
  await run('click', await uiRef('发送', 'button', '.ai-assistant-input'));
}

async function registerModel(action) {
  const name = `Lifecycle ${action}`;
  const payload = {
    api_format: 'openai_compatible', provider_name: name, base_url: server.apiBaseFor(action),
    api_key: 'fixture-key', endpoint_model_id: name, display_name: name,
    context_window_tokens: 32000, max_output_tokens: 2048, supports_image_input: false,
  };
  const created = await prepareJson('/api/v1/custom-api-onboarding/models', payload);
  return { name, id: created.model_id };
}

const prepareJson = (route, payload) => evaluate(`const session=await window.electronAPI.invoke('api:get-port');const r=await fetch('http://127.0.0.1:'+session.port+${json(route)},{method:'POST',headers:{'content-type':'application/json','x-api-token':session.token},body:${json(json(payload))}});const data=await r.json();if(!r.ok)throw new Error(JSON.stringify(data));return data;`);

async function prepareCorpus() {
  const embedding = await prepareJson('/api/v1/custom-api-onboarding/capabilities/models', {
    api_format: 'openai_embeddings', provider_name: 'Lifecycle embedding fixture',
    base_url: `${embeddingFixture.baseUrl}/v1`, api_key: 'fixture-key', endpoint_model_id: 'lifecycle-embedding',
  });
  const md = '# Apple orchard\n\nSynthetic apple orchard grows apples in Taiwan.';
  await evaluate(`const session=await window.electronAPI.invoke('api:get-port');const data=new FormData();data.append('file',new File([${json(md)}],'lifecycle.md'));data.append('kbId','default');data.append('embedding_model_id',${json(embedding.model_id)});const response=await fetch('http://127.0.0.1:'+session.port+'/api/v1/plugins/knowledge/documents/upload',{method:'POST',headers:{'x-api-token':session.token},body:data});const result=await response.json();if(!response.ok)throw new Error(JSON.stringify(result));return result;`);
}

async function openStoreDetail() {
  await run('click', await uiRef('插件', 'button', 'aside'));
  await run('click', await uiRef('知识库', 'heading', 'main'));
}

async function clickUninstall(deleteData = false) {
  await run('click', await uiRef('卸载', 'button', 'main'));
  const modal = '.modal-overlay--alert';
  const dedicated = '.plugin-store-uninstall-dialog';
  await run('wait', '--selector', modal);
  const hasData = (await run('eval', `Boolean(document.querySelector(${json(dedicated)}))`)).value;
  if (deleteData) {
    assert.ok(hasData, 'delete case requires a populated fixture and dedicated confirmation');
    await run('click', '--selector', `${dedicated} label`);
  }
  await run('shot');
  await run('click', await uiRef(deleteData ? '卸载并删除' : '卸载', 'button', modal));
}

let db;
let failed;
const baseTools = ['list_files', 'read_file', 'grep', 'edit_file', 'write_file', 'shell', 'process', 'skill'];
function checkDefaultTools(request, enabled) {
  assert.ok(request);
  for (const name of baseTools) assert.ok(request.toolNames.includes(name), name);
  for (const name of [toolName, 'knowledge_read']) assert.equal(request.toolNames.includes(name), enabled, name);
  for (const name of ['search_in_knowledgebase', 'list_knowledge_base', 'browse_document_by_chunk'])
    assert.ok(!request.toolNames.includes(name), name);
}
async function checkNewSession(id, model, enabled) {
  await selectModel(model);
  await send(`Lifecycle ${id}: report readiness.`);
  await run('wait', '--text', `ready-${id}`);
  checkDefaultTools(server.observations().find(row => row.sessionId === id), enabled);
  await run('shot');
}
let citationRunId;
let citationTurnId;
let citationFacts;
function readSavedTurn() {
  // 用 Conversation 级引用分配记录与当时的成功事件对账；重启后仍由同一会话/turn 持有这个 ref 和编号。
  const facts = db.prepare("SELECT payload FROM events WHERE run_id=? AND type='tool_output' ORDER BY rowid").all(citationRunId)
    .map(row => JSON.parse(row.payload)).filter(event => event.turn_id === citationTurnId);
  const citations = facts.flatMap(event => event.data?.citations?.citations ?? []);
  for (const citation of citations) {
    const claim = db.prepare('SELECT source_identity FROM conversation_citation_ref_claims WHERE conversation_id=? AND ref=?').get(citationConversation, citation.ref);
    assert.deepEqual(JSON.parse(claim.source_identity), ['knowledge_base', citation.docId, citation.blockId]);
  }
  return citations;
}
let busyMessages;
let savedCitation;
let citationConversation;

async function checkSavedCitation(deleted, label) {
  await run('open', citationConversation);
  const selector = `.conversation-citation-node[data-citation-ref=${JSON.stringify(savedCitation.ref)}]`;
  await run('wait', '--selector', selector);
  await run('shot');
  await openCitationUsingKeyboard(run, selector);
  await run('wait', '--selector', '.citation-popover .citation-snippet');
  if (deleted) await run('wait', '--selector', '.citation-popover .citation-source-deleted');
  const state = await evaluate(`
    const auth = await window.electronAPI.invoke('api:get-port');
    const route = ${json(`/api/v1/knowledge-base/citation-sources/${encodeURIComponent(savedCitation.docId)}/deletion`)};
    const response = await fetch('http://127.0.0.1:' + auth.port + route, { headers: { 'x-api-token': auth.token } });
    return { status: response.status, result: await response.json(), panel: document.querySelector('.citation-popover')?.innerText };`);
  evidence.json(label, state);
  assert.equal(state.status, 200);
  assert.deepEqual(state.result, { deleted });
  assert.match(state.panel, /Synth(?:etic)? apple orchard grows apples in Taiwan/u);
  assert.equal(state.panel.includes('来源已删除'), deleted);
  await run('shot');
}

try {
  const up = await run('up', '--size', '1440x1000', '--mode', 'bundled');
  const firstModel = await registerModel('never-installed');
  await run('reload');
  await evidence.check('首次安装前的新会话保留八个基础工具', async () => {
    await checkNewSession('never-installed', firstModel.name, false);
  });
  await installKnowledgeForScenario(run);
  if (compareRetry) await installCompatibilitySkill(up.root, prepareJson);
  db = new DatabaseSync(up.workspaceDb, { readOnly: true });
  const entries = await evaluate('return (await window.electronAPI.plugins.rendererEntries()).data;');
  assert.equal(entries.find(entry => entry.pluginId === 'knowledge')?.entryUrl, 'plugin://knowledge/dist/renderer/index.js');
  evidence.json('candidate', { gitHead: up.gitHead, mode: up.options.mode, entries });
  const modelNames = new Map();
  const catalogModel = compareRetry ? await registerModel('retry-catalog') : undefined;
  for (const sessionId of Object.keys(plans).filter(id => id !== 'never-installed' && id !== 'retry-catalog'))
    modelNames.set(sessionId, (await registerModel(sessionId)).name);
  await prepareCorpus();
  await until(() => db.prepare("SELECT status FROM kb_documents WHERE filename='lifecycle.md'").get(), row => row?.status === 'completed', 'fixture ingestion', 45_000);
  await run('reload');
  await run('wait', '--selector', sidebar);
  await run('click', '--selector', '[data-linnya-tooltip="设置"]');
  await run('click', '--selector', '[data-tab-id="ai-features"]');
  await run('click', 'text=自动生成对话标题');
  await run('click', await uiRef('关闭设置'));
  await run('click', 'text=管理知识库');
  await run('click', 'text=关联');
  await run('click', await uiRef('保存', 'button', '.modal-overlay'));
  const readAgentRuns = () => db.prepare("SELECT id,conversation_id,status,end_ts,error_json FROM runs WHERE agent_spec_id='default' ORDER BY rowid DESC").all();
  const readRun = id => db.prepare('SELECT id,conversation_id,status,current_node,pause_reason,end_ts,error_json FROM runs WHERE id=?').get(id);
  const readEvents = id => db.prepare('SELECT type,payload FROM events WHERE run_id=? ORDER BY rowid').all(id).map(row => ({ type: row.type, body: JSON.parse(row.payload) }));
  const readInstalled = () => db.prepare("SELECT installed FROM installed_plugins WHERE plugin_id='knowledge'").get();
  const readEnabled = () => db.prepare("SELECT 1 FROM enabled_plugins WHERE plugin_id='knowledge'").get() !== undefined;

  await evidence.check('检索中断后原 run 和 turn 可继续，引用沿用同一来源并递增编号', async () => {
    await selectModel(modelNames.get('recovery'));
    await send('Search the orchard corpus twice.');
    await until(() => server.observations(), rows => rows.some(row => row.sessionId === 'recovery' && row.state === 'held'), 'second search decision');
    const held = readAgentRuns()[0];
    const cli = async (instance, ...args) => {
      const { stdout } = await promisify(execFile)('pnpm', ['-s', 'linnya:cli', ...args], {
        env: { ...process.env, LINNYA_CLI_CONNECTION_FILE: instance.connectionFile }, timeout: 30_000,
      });
      return JSON.parse(stdout);
    };
    const callCli = (instance, command) => cli(instance, command, held.conversation_id, '--run', held.id);
    const before = (await callCli(up, 'status')).run;
    const requestsBeforeSecond = embeddingFixture.requests.length;
    embeddingFixture.setDelay(10_000, '/v1/embeddings');
    server.release('recovery', 'before-second-search');
    await until(() => embeddingFixture.requests.slice(requestsBeforeSecond), rows => rows.some(row => row.path === '/v1/embeddings'), 'second real search');
    const previous = readEvents(held.id);
    assert.ok(previous.some(row => row.type === 'tool_call_decision' && row.body.tool_call_id === 'second'));
    const outputs = previous.filter(row => row.type === 'tool_output');
    assert.deepEqual(outputs.map(row => row.body.tool_call_id), ['first']);
    assert.equal(outputs[0].body.status, 'success');
    const first = outputs[0].body.data.citations.citations[0];
    assert.equal(first.index, 1);
    evidence.json('interrupted-search', { before, previous });

    // 第一条结果已提交、第二条已到外部嵌入服务，只有此时才能模拟未知结果窗口。
    const table = readProcessTable();
    const backend = [...observeTree(up.electron, table).values()]
      .find(entry => entry.parent === up.electron.pid && entry.command.endsWith('/dist/main/app-server-entry.cjs'));
    assert.ok(backend && sameProcess(up.electron, table));
    for (const owned of [backend, up.electron]) {
      assert.ok(sameProcess(owned));
      process.kill(owned.pid, 'SIGKILL');
    }
    db.close();
    db = undefined;
    await run('stop');
    embeddingFixture.setDelay(0);
    if (compareRetry) await verifyInterruptedSearchRetry({
      up, run, evidence, before, first, previous, until, status: async instance => (await callCli(instance, 'status')).run,
      resumeFromCli: instance => callCli(instance, 'resume'),
      observeCatalog: async (instance, projectId) => {
        // 另开会话让默认 Agent 把真实工具清单发给本地模型，避免向待恢复的 run 写入任何事实。
        const { receipt } = await cli(instance, 'send', 'Report readiness.', '--project', projectId, '--agent', 'default', '--model', catalogModel.id);
        assert.notEqual(receipt.conversation_id, before.conversation_id);
        const completed = await until(async () => (await cli(instance, 'status', receipt.conversation_id, '--run', receipt.run_id)).run,
          value => value.status === 'completed', 'tool catalog request completed');
        assert.equal(completed.run_id, receipt.run_id);
        const request = server.observations().filter(row => row.sessionId === 'retry-catalog').at(-1);
        checkDefaultTools(request, true);
        return [...request.toolNames].sort();
      },
      embeddings: () => embeddingFixture.requests.filter(row => row.path === '/v1/embeddings').length,
      modelCalls: () => server.observations().filter(row => row.sessionId === 'recovery').length,
    });
    const requests = () => [embeddingFixture.requests.length, server.observations().filter(row => row.sessionId === 'recovery').length];
    if (compareRetry) await verifyPluginCompatibility({ up, run, evidence, evaluate, requests, status: async instance => (await callCli(instance, 'status')).run });
    const restarted = await run('up', '--size', '1440x1000', '--mode', 'bundled', '--no-build');
    assert.equal(restarted.workspaceDb, up.workspaceDb);
    db = new DatabaseSync(restarted.workspaceDb, { readOnly: true });
    const paused = (await callCli(restarted, 'status')).run;
    assert.equal(paused.status, 'paused');
    assert.equal(paused.pause.settled, true);
    if (compareRetry) await verifySkillCompatibility({ evidence, evaluate, prepareJson, requests, status: async () => (await callCli(restarted, 'status')).run });
    const { receipt } = await callCli(restarted, 'resume');
    assert.equal(receipt.run_id, before.run_id);
    assert.equal(receipt.turn_id, before.turn_id);
    assert.notEqual(receipt.execution_id, before.execution_id);
    const settled = await until(() => readRun(held.id), row => Boolean(row.end_ts) || row.status === 'paused', 'resumed run settled', 45_000);
    const events = readEvents(held.id);
    evidence.json('resumed-search', { paused, receipt, settled, events });
    assert.equal(settled.status, 'completed');
    const returned = events.filter(row => row.type === 'tool_output');
    assert.deepEqual(returned.map(row => row.body.tool_call_id), ['first', 'second']);
    assert.ok(returned.every(row => row.body.status === 'success' && row.body.turn_id === before.turn_id));
    assert.equal(events.filter(row => row.type === 'user_input').length, 1);
    assert.equal(events.filter(row => row.type === 'final_answer').length, compareRetry ? 2 : 1);
    const second = returned[1].body.data.citations.citations[0];
    assert.equal(second.index, 2);
    assert.equal(second.ref, first.ref);
    assert.equal(second.docId, first.docId);
    assert.equal(second.blockId, first.blockId);
    const claim = db.prepare('SELECT source_identity FROM conversation_citation_ref_claims WHERE conversation_id=? AND ref=?').get(held.conversation_id, first.ref);
    assert.deepEqual(JSON.parse(claim.source_identity), ['knowledge_base', first.docId, first.blockId]);
    await run('open', held.conversation_id);
    await run('wait', '--text', 'recovery-completed');
    await run('shot');
    await run('click', await uiRef('新对话', 'button', 'aside'));
  });

  await evidence.check('深搜使用原运行的模型，子运行与父工具均完成', async () => {
    await selectModel(modelNames.get('deep-model-inheritance'));
    await send('Use deep search to look for a document with no match.');
    await run('wait', '--text', 'deep-search-finished');
    const finished = await until(() => readAgentRuns()[0], value => Boolean(value?.end_ts), 'parent completed');
    assert.equal(finished.status, 'completed');
    const events = readEvents(finished.id);
    const output = events.find(event => event.type === 'tool_output' && event.body.tool_name === toolName);
    assert.equal(output?.body.status, 'success');
    assert.equal(output.body.data.search_strategy, 'deep');
    const child = db.prepare('SELECT id,status,parent_run_id FROM runs WHERE id=?')
      .get(output.body.data.subrun_id);
    assert.equal(child.status, 'completed');
    assert.equal(child.parent_run_id, finished.id);
    // 父子都调用同一模型端点，子 Agent 只看到组装等内部工具。
    const requests = server.observations().filter(row => row.sessionId === 'deep-model-inheritance');
    assert.equal(requests.length, 3);
    checkDefaultTools(requests[0], true);
    assert.ok(requests[1].toolNames.includes('assemble_documents'));
    assert.ok(!requests[1].toolNames.includes(toolName));
    checkDefaultTools(requests[2], true);
    evidence.json('deep-model-inheritance', { finished, child, events, requests });
    await run('shot');
    await run('click', await uiRef('新对话', 'button', 'aside'));
  });

  await evidence.check('真实检索进行中：停用与卸载是否会阻拦、原运行是否完成', async () => {
    await selectModel(modelNames.get('in-flight'));
    const before = embeddingFixture.requests.length;
    embeddingFixture.setDelay(10_000, '/v1/embeddings');
    await send('E7 active search');
    await until(() => embeddingFixture.requests.slice(before), requests => requests.some(request => request.path === '/v1/embeddings'), 'real search reached embedding provider');
    const runId = readAgentRuns()[0].id;
    await run('shot');
    await openStoreDetail();
    await run('click', '--selector', toggle);
    await run('wait', '--selector', '.notification-content');
    await run('wait', '--selector', `${toggle} input:not(:disabled)`);
    assert.equal(
      (await run('eval', `document.querySelector(${json(`${toggle} input`)}).checked`)).value,
      true,
      'Rejected disable must leave the visible switch enabled'
    );
    const toggleMessage = (await run('eval', `document.querySelector('.notification-content')?.textContent?.trim()`)).value;
    await run('shot');
    await clickUninstall();
    await run('wait', '--selector', '.notification-content');
    const uninstallMessage = (await run('eval', `[...document.querySelectorAll('.notification-content')].map(item=>item.textContent.trim())`)).value;
    busyMessages = { toggleMessage, uninstallMessage };
    await run('shot');
    const during = { enabled: readEnabled(), installation: readInstalled(), run: readRun(runId) };
    const after = await until(() => readRun(runId), value => Boolean(value?.end_ts), 'in-flight search completion');
    const events = readEvents(runId);
    evidence.json('in-flight-search', { toggleMessage, uninstallMessage, during, after, events });
    assert.equal(during.enabled, true);
    assert.equal(during.installation.installed, 1);
    assert.equal(during.run.status, 'running');
    assert.equal(after.status, 'completed');
    const returnedSources = events.find(event => event.type === 'tool_output'
      && event.body.tool_name === toolName && event.body.status === 'success')?.body.data?.citations?.citations;
    savedCitation = returnedSources?.find(citation => citation.docTitle === 'lifecycle.md');
    assert.ok(savedCitation, 'the in-flight search must return real citations');
    citationConversation = after.conversation_id;
    citationRunId = after.id;
    citationTurnId = events.find(event => event.type === 'tool_output' && event.body.tool_name === toolName).body.turn_id;
    citationFacts = readSavedTurn();
    assert.equal(savedCitation.index, 1);
    assert.ok(events.some(event => event.type === 'final_answer'));
    embeddingFixture.setDelay(0);
    await checkSavedCitation(false, 'active-source');
    await run('click', await uiRef('新对话', 'button', 'aside'));
  });

  for (const { id, operation, priorSearch } of cases) {
    await evidence.check(`撤回旧工具后原对话仍继续：${id}`, async () => {
      const previous = readAgentRuns()[0]?.id;
      await selectModel(modelNames.get(id));
      await send(`E7 ${id}: inspect the synthetic knowledge library.`);
      const observations = await until(() => server.observations(), values => values.some(row => row.sessionId === id && row.state === 'held'), 'model hold');
      const offered = observations.find(row => row.sessionId === id && row.state === 'held');
      checkDefaultTools(offered, true);
      const heldRun = await until(() => readAgentRuns()[0], value => value?.id !== undefined && value.id !== previous, 'run admitted');
      assert.equal(heldRun.end_ts, null);
      const earlierEvents = readEvents(heldRun.id);
      assert.equal(earlierEvents.filter(event => event.type === 'tool_output').length, priorSearch ? 1 : 0);
      await run('shot');

      await run('click', await uiRef('插件', 'button', 'aside'));
      if (operation === 'disable') {
        await run('click', '--selector', toggle);
      } else {
        await run('click', await uiRef('知识库', 'heading', 'main'));
        await clickUninstall(operation === 'uninstall-delete');
        await until(readInstalled, row => row?.installed === 0, 'uninstalled');
      }
      await until(readEnabled, enabled => !enabled, 'knowledge disabled');
      await run('wait', '--selector', sidebar, '--state', 'detached');
      const beforeRelease = readRun(heldRun.id);
      await run('shot');
      server.release(id, 'before-call');
      const settled = await until(() => readRun(heldRun.id), value => value?.status === 'paused' || Boolean(value?.end_ts), 'old run settled');
      const oldEvents = readEvents(heldRun.id);
      evidence.json(`${id}-old-run`, { offered, heldRun, beforeRelease, settled, events: oldEvents });
      assert.ok(oldEvents.some(event => event.type === 'tool_call_decision'), 'the real tool loop must accept the model decision');
      assert.equal(settled.status, 'completed', 'late call must not pause the original run');
      const outputs = oldEvents.filter(event => event.type === 'tool_output' && event.body.tool_name === toolName);
      assert.equal(outputs.filter(event => event.body.status === 'success').length, priorSearch ? 1 : 0);
      const refusals = outputs.filter(event => event.body.status === 'error');
      assert.equal(refusals.length, 1);
      assert.equal(refusals[0].body.error_code, 'PLUGIN_TOOL_UNAVAILABLE');
      assert.ok(refusals[0].body.observation.includes(unavailable));
      const title = db.prepare('SELECT title FROM conversations WHERE conversation_id=?').get(heldRun.conversation_id).title;
      await run('click', await uiRef('新对话', 'button', 'aside'));
      await run('click', await uiRef('历史对话', 'button', 'header'));
      await run('wait', '--text', title);
      await run('click', `text=${title}`);
      await run('wait', '--text', `continued-${id}`);
      await run('shot');
      await run('snapshot', '--max-lines', '140');

      // 回到同一项目的新对话，通过相同设置发出新请求，和旧 run 实际收到的工具对比。
      await run('click', await uiRef('新对话', 'button', 'aside'));
      await selectModel(modelNames.get(`${id}-new`));
      await send(`E7 ${id}: new turn after the plugin state change.`);
      await run('wait', '--text', `new-turn-${id}`);
      await run('shot');
      const modelRequests = server.observations().filter(row => row.sessionId === id || row.sessionId === `${id}-new`);
      evidence.json(`${id}-model-requests`, modelRequests);
      assert.equal(beforeRelease.end_ts, null, 'the held run was cancelled before the model sent the old tool call');
      const fresh = modelRequests.find(row => row.sessionId === `${id}-new`);
      const continued = modelRequests.filter(row => row.sessionId === id).at(-1);
      assert.equal(continued.latestRole, 'tool');
      assert.ok(!continued.toolNames.some(name => [toolName, 'knowledge_read'].includes(name)), 'the old run must receive the refreshed tool list');
      checkDefaultTools(fresh, false);
      assert.ok(!fresh.toolNames.some(name => [toolName, 'knowledge_read'].includes(name)), 'a fresh run must not expose unavailable knowledge tools');

      await checkSavedCitation(operation === 'uninstall-delete', `${id}-saved-source`);

      if (operation !== 'uninstall-delete') {
        await run('click', await uiRef('插件', 'button', 'aside'));
        if (operation === 'disable') {
          await run('click', '--selector', toggle);
        } else {
          await run('click', 'text=插件市场');
          await run('click', await uiRef('知识库', 'heading', 'main'));
          await run('click', await uiRef('安装', 'button', 'main'));
        }
        await run('wait', '--selector', sidebar);
        await run('shot');
        await run('click', await uiRef('新对话', 'button', 'aside'));
      }
    });
  }
  await evidence.check('商店解释正在检索时为什么不能停用或卸载', async () => {
    assert.ok(busyMessages.toggleMessage.includes(busy), 'disable must explain why it is blocked');
    assert.ok(busyMessages.uninstallMessage.some(message => message.includes(busy)), 'uninstall must explain why it is blocked');
  });
  await evidence.check('清空后已删除标记和历史摘录在 Desktop 重启与重装后都保留', async () => {
    await run('stop');
    const restarted = await run('up', '--size', '1440x1000', '--mode', 'bundled', '--no-build');
    assert.equal(restarted.workspaceDb, up.workspaceDb);
    db.close();
    db = new DatabaseSync(restarted.workspaceDb, { readOnly: true });
    assert.deepEqual(readSavedTurn(), citationFacts);
    await checkSavedCitation(true, 'deleted-source-after-restart');
    await installKnowledgeForScenario(run);
    await checkNewSession('reinstalled', modelNames.get('reinstalled'), true);
    await checkSavedCitation(true, 'deleted-source-after-reinstall');
  });
} catch (error) {
  failed = error;
  evidence.error(error);
  try { await run('shot'); } catch { /* 启动失败没有画面。 */ }
} finally {
  evidence.json('model-requests', server.observations());
  db?.close();
  try { evidence.json('cleanup', await test.finish({ clean: !failed })); } catch (error) { failed ??= error; evidence.error(error); }
  await server.close();
  await embeddingFixture.close();
  console.log(json(evidence.finish()));
}
if (failed) throw failed;

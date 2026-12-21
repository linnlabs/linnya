import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { acceptance } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';
import { startScriptedModel } from './scriptedModel.mjs';

/**
 * 主控派活到用户拍板的整条链路：只把外部模型换成本机脚本，命令、沙箱、持久化、唤醒和界面都走真实应用。
 * 用户发一句话，主控派出一段对话；那段对话交一张带前后对比图的决策卡；主控看过后转交；用户在总览就地选定；
 * 答复送回原对话继续做完，主控再被叫醒收尾。另外核对被派的运行报错中断后主控接着派、命令审批卡上的用途说明，
 * 以及总览对审批和提问的计数。
 */
const evidence = createEvidence('conversation-coordination', { files: [
  'scripts/e2e/conversation-coordination/coordination.acceptance.mjs',
  'scripts/e2e/conversation-coordination/scriptedModel.mjs',
] });
const json = JSON.stringify;
const MODEL_NAME = 'Coordination fixture';
const APPROVAL_COMMAND = 'mkdir draft-cache && rm -r draft-cache';

/** 前后对比用的合成图：同一张表，改前密、改后疏。 */
async function tableImage(rows, color) {
  const lines = Array.from({ length: rows }, (_, index) => {
    const height = 300 / rows;
    const y = 40 + index * height;
    return `<rect x="30" y="${y}" width="${200 + ((index * 67) % 160)}" height="${height * 0.45}" rx="4" fill="${color}" opacity="${index === 0 ? 1 : 0.45}"/>
      <rect x="440" y="${y}" width="${70 + ((index * 41) % 90)}" height="${height * 0.45}" rx="4" fill="${color}" opacity="0.7"/>`;
  }).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#fbfaf7"/>${lines}</svg>`;
  return (await sharp(Buffer.from(svg)).png({ palette: true }).toBuffer()).toString('base64');
}
const [before, after] = await Promise.all([tableImage(12, '#6f7f95'), tableImage(6, '#3f8f7f')]);

const shell = (description, command) => ({ tool: 'shell', args: { description, command } });
const found = (pattern, text, label) => {
  const match = pattern.exec(text);
  if (!match) throw new Error(`${label} not found in: ${text.slice(0, 600)}`);
  return match[1];
};
let delegationId;
let relayId;
const model = await startScriptedModel([
  { marker: '#主控', steps: [
    () => ({ tool: 'write_file', args: { locator: 'workspace:/项目进展.md',
      content: '# 项目进展\n\n第三章数据表正在核对，其余章节已定稿。\n\n## 接下来\n\n- 等第三章的排版方案定下来\n- 合并全文，统一图表编号\n' } }),
    () => shell('登记项目进展文档', 'linnya progress set workspace:/项目进展.md'),
    () => shell('派出第三章核对', 'linnya delegations start --agent default --title "核对第三章数据表" --request-id chapter-3 --prompt "#第三章 核对第三章的数据表。数字对不上的改正，表格太密时先提方案，不要直接改版式。"'),
    result => {
      delegationId = found(/"id":\s*\\?"([0-9a-f-]{36})/u, result, 'delegation id');
      return { text: '第三章的数据核对已经派出去，完成后我来复核。' };
    },
    () => shell('查看第三章核对结果', `linnya delegations show ${delegationId}`),
    () => shell('查看待决定的方案', 'linnya decisions list'),
    result => shell('把版式方案转交用户', `linnya decisions forward ${found(/(dec_\w+) \|/u, result, 'card id')} --recommendation "赞成拆成两张表。数字我抽查了三处，与来源一致。"`),
    () => ({ text: '第三章数字已核对。版式有两种做法，需要你定一下。' }),
    () => shell('核对第三章最终结果', `linnya conversations list`),
    () => ({ text: '第三章已按你选的方案改完，我核对过表头和合计。' }),
  ] },
  { marker: '#第三章', steps: [
    () => shell('生成版式对比图', `printf %s ${before} | base64 -d > before.png && printf %s ${after} | base64 -d > after.png && ls`),
    () => shell('提交版式方案', `linnya decisions create --title "第三章数据表的版式" --body '原表 12 行 9 列，正文宽度下字号只剩 7 磅，打印后看不清。建议按指标拆成两张表，列宽随内容。\n\n![原表](before.png) ![拆分后](after.png)' --option split="拆成两张表" --option-detail split="每张 6 行，字号回到 9 磅，多占半页" --option keep="保留一张表，改横排" --option-detail keep="不增加篇幅，这一页需要转向阅读" --recommend split --meanwhile "先核对第四章引用的数字"`),
    () => ({ text: '数字已核对，改正两处。版式方案已提交。' }),
    () => ({ text: '已拆成两张表，合计与原表一致。' }),
  ] },
  { marker: '#接力', steps: [
    () => shell('派出第四章引用核对', 'linnya delegations start --agent default --title "补全第四章引用" --request-id chapter-4 --prompt "#第四章 把第四章缺的两处引用补全。"'),
    result => {
      relayId = found(/"id":\s*\\?"([0-9a-f-]{36})/u, result, 'delegation id');
      return { text: '第四章已派出。' };
    },
    () => shell('查看第四章停在哪里', `linnya delegations show ${relayId}`),
    result => {
      assert.match(result, /interrupted/u);
      assert.match(result, /lead_continue/u);
      return shell('让第四章接着做', `linnya delegations continue ${relayId} --request-id chapter-4-again --prompt "上一轮因模型报错停下。先看已经补了哪些，再补剩下的。"`);
    },
    () => ({ text: '第四章因模型报错停过一次，已让它接着做。' }),
    () => ({ text: '第四章的引用已补全。' }),
  ] },
  { marker: '#第四章', steps: [
    () => ({ httpError: 400 }),
    () => ({ text: '两处引用已补全。' }),
  ] },
  { marker: '#清理', steps: [
    () => shell('删除上一版草稿的缓存', APPROVAL_COMMAND),
    () => ({ text: '缓存已删除。' }),
  ] },
  { marker: '#配图', steps: [
    () => shell('提交配图方案', 'linnya decisions create --title "封面配图用哪一种" --body "两种都能赶上排期。" --option photo="照片" --option draw="插画" --recommend photo'),
    () => ({ text: '配图方案已提交。' }),
    () => ({ text: '好，封面用照片。' }),
  ] },
  { marker: '#一并处理', steps: [
    () => ({ tool: 'shell', args: { description: '请用户确认一次', command: 'linnya needs confirm', initial_wait_ms: 30_000 } }),
    () => ({ text: '已按确认的清单处理。' }),
  ] },
  { marker: '#提问', steps: [
    () => ({ tool: 'ask', args: { questions: [{ id: 'reader', type: 'text', question: '这份报告主要给谁看？' }] } }),
    () => ({ text: '明白，按管理层的阅读习惯来写。' }),
  ] },
]);

const test = acceptance(`coordination-${process.pid}`, { evidence });
const { run } = test;
const evaluate = async code => (await run('eval', `(async()=>{${code}})()`)).value;
async function until(read, accepts, label, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await read();
    if (accepts(last)) return last;
    if (model.errors.length > 0) assert.fail(`${label}: ${model.errors.join('; ')}`);
    await delay(200);
  }
  assert.fail(`${label}: ${json(last)?.slice(0, 600)}`);
}
const waitForText = (text, timeout) => until(() => evaluate(`return document.body.innerText.includes(${json(text)});`), Boolean, `等待出现 ${text}`, timeout);
async function uiRef(label, role, within) {
  const { entries } = await run('snapshot', '--json', '--role', role, '--max-lines', '200', ...(within ? ['--within', within] : []));
  const matched = entries.filter(entry => entry.role === role && (typeof label === 'string' ? entry.name === label : label.test(entry.name)));
  assert.equal(matched.length, 1, `${role} ${label}: ${json(entries).slice(0, 800)}`);
  return matched[0].ref;
}
const click = async (label, role, within) => run('click', await uiRef(label, role, within));
const summary = () => evaluate(`const session=await window.electronAPI.invoke('api:get-port');
  const response=await fetch('http://127.0.0.1:'+session.port+'/api/v1/workbench/summary',{headers:{'X-API-Token':session.token}});
  if(!response.ok)throw new Error(await response.text());return response.json();`);
const needs = async () => (await summary()).projects.flatMap(project => project.needs);
async function startNewConversation() {
  await run('click', '--selector', '.sidebar-fixed-top .sidebar-entry, .project-nav-create-button');
  await run('wait', '--expr', `Boolean(document.querySelector('.ai-assistant-input .ProseMirror[contenteditable="true"]'))
    && Boolean(document.querySelector('.ai-assistant-input .send-button:not(.is-running)'))`);
  await click(/^选择选项(?::|$)/u, 'button', '.ai-assistant-input');
  await click(MODEL_NAME, 'option', '.select-options[role="listbox"]');
}
async function send(text) {
  await run('click', '--selector', '.ai-assistant-input .ProseMirror[contenteditable="true"]');
  await run('type', text);
  await click('发送', 'button', '.ai-assistant-input');
}
const openWorkbench = async () => {
  // 总览跨项目，入口在项目外的那层侧栏；人在项目里时先退出来。
  if (await evaluate(`return Boolean(document.querySelector('.project-nav-create-button'));`)) await click('返回', 'button', 'aside');
  await click(/^总览/u, 'button', 'aside');
  await run('wait', '--selector', '[data-testid="workbench-view"]', '--timeout', '15000');
};

let failed;
try {
  await run('up', '--size', '1440x1000', ...(process.env.CI ? ['--no-build'] : []));
  await evaluate(`const session=await window.electronAPI.invoke('api:get-port');
    const response=await fetch('http://127.0.0.1:'+session.port+'/api/v1/custom-api-onboarding/models',{method:'POST',
      headers:{'X-API-Token':session.token,'content-type':'application/json'},
      body:${json(json({ provider_name: MODEL_NAME, api_format: 'openai_compatible', base_url: model.url, api_key: model.apiKey,
        endpoint_model_id: 'coordination-fixture', display_name: MODEL_NAME, context_window_tokens: 64000, max_output_tokens: 4096, supports_image_input: false }))}});
    if(!response.ok)throw new Error(await response.text());
    // 自动标题会另发一次请求，脚本按步作答，不能应答；这里不验标题。
    const { useConversationTitleSettingsStore } = await import('/apps/renderer/domains/conversation/features/conversation-title/store/conversationTitleSettingsStore.ts');
    useConversationTitleSettingsStore().setAutomaticTitleEnabled(false);`);
  await run('reload');
  await click('打开项目', 'button', '.sidebar-project-list');
  // 探针窗口是隐藏的，不会有真实焦点；这里验的是用户正看着窗口的情形。
  await evaluate(`window.dispatchEvent(new Event('focus'));`);

  await evidence.check('主控派出一段对话；对方交卡后主控被叫醒，看过再转交给用户', async () => {
    await startNewConversation();
    await send('#主控 把选题报告收尾。第三章的数据表请找人核对，我只看需要我定的。');
    await waitForText('第三章的数据核对已经派出去', 60_000);
    await run('shot');
    await waitForText('版式有两种做法，需要你定一下', 40_000);
    const [need] = await until(needs, list => list.length === 1, '总览只剩这一件待办');
    evidence.json('forwarded-need', need);
    assert.equal(need.kind, 'decision');
    await delay(1_000);
    await run('shot');
    const notices = await evaluate(`return [...document.querySelectorAll('[role="alert"], [role="status"]')].map(item => item.innerText.trim()).filter(Boolean);`);
    evidence.json('notices-while-looking', notices);
    assert.ok(notices.every(text => !text.includes('第三章数据表的版式')), '正看着主控对话时不再弹这张卡的通知');
  });

  await evidence.check('侧栏里被派的对话收在主控下面，默认不占一行', async () => {
    const sidebar = await evaluate(`return document.querySelector('aside').innerText;`);
    evidence.json('sidebar', sidebar);
    assert.doesNotMatch(sidebar, /核对第三章数据表/u);
    await run('shot', '--selector', 'aside');
  });

  await evidence.check('用户在总览就地看完对比图并选定，待办随即清空', async () => {
    await openWorkbench();
    await run('wait', '--selector', '[data-testid="workbench-need"]', '--timeout', '15000');
    await run('shot');
    await run('click', '--selector', '[data-testid="workbench-need"]');
    await run('wait', '--selector', '[data-testid="workbench-decision"] [data-testid="decision-card"] img', '--timeout', '15000');
    await delay(500);
    await run('shot');
    await run('click', '--selector', '[data-testid="workbench-need-open-origin"]');
    await run('wait', '--expr', `document.activeElement?.closest('[data-testid="decision-card"]') !== null`, '--timeout', '15000');
    await delay(500);
    const landed = await evaluate(`const card = document.activeElement.closest('[data-testid="decision-card"]').getBoundingClientRect();
      return { top: card.top, height: window.innerHeight, focused: document.activeElement.textContent };`);
    evidence.json('landed-card', landed);
    assert.ok(landed.top >= 0 && landed.top < landed.height, '打开对话后卡片在可视区内');
    await run('shot');
    // 从侧栏进总览是重新开始，不沿用上次展开的那一件。
    await openWorkbench();
    await run('wait', '--selector', '[data-testid="workbench-need"]', '--timeout', '15000');
    await run('click', '--selector', '[data-testid="workbench-need"]');
    await run('wait', '--selector', '[data-testid="workbench-decision"] [data-testid="decision-card"] img', '--timeout', '15000');
    // 单选框本身是隐藏的，用户点的是整行；选非推荐项，证明送回去的是用户的选择。
    await run('click', 'text=保留一张表，改横排');
    await run('shot', '--selector', '[data-testid="workbench-decision"]', '--pad', '16');
    await click(/选定|提交|确定/u, 'button', '[data-testid="workbench-decision"] form');
    await until(needs, list => list.length === 0, '选定后没有待办');
    await delay(500);
    await run('shot');
  });

  await evidence.check('答复送回被派对话继续做完，主控再被叫醒收尾', async () => {
    await until(async () => model.remaining(), left => left['#主控'] === 0 && left['#第三章'] === 0, '两段对话都走完', 90_000);
  });

  await evidence.check('被派的运行因模型报错中断，主控被叫醒后接着派，直到做完', async () => {
    await startNewConversation();
    await send('#接力 第四章缺两处引用，请找人补上。');
    await waitForText('已让它接着做', 60_000);
    await waitForText('第四章的引用已补全', 60_000);
    await delay(500);
    await run('shot');
    assert.deepEqual(await needs(), [], '主控自己处理的中断不算用户的事');
    // 主控两次被叫醒都没有用户消息，过程要收在各自那一轮里，不能并进用户发话的那一轮。
    const timeline = await evaluate(`return document.querySelector('.virtual-conversation-canvas').innerText;`);
    evidence.json('woken-rounds', timeline);
    assert.match(timeline, /已工作[^]*第四章已派出[^]*已工作[^]*已让它接着做[^]*第四章的引用已补全/u);
    assert.equal(timeline.match(/已工作/gu).length, 2, '最后一轮只回了一句话，没有过程可收');
  });

  await evidence.check('命令审批卡先写用途，再给命令原文；总览计入一件', async () => {
    await startNewConversation();
    await send('#清理 删掉上一版草稿的缓存。');
    await run('wait', '--selector', '.command-approval-panel', '--timeout', '60000');
    assert.match(await evaluate(`return document.querySelector('.command-approval-panel').innerText;`), /删除上一版草稿的缓存/u);
    await run('shot');
    await openWorkbench();
    const [need] = await until(needs, list => list.length === 1, '审批计入一件');
    assert.equal(need.kind, 'approval');
    await run('wait', '--selector', '[data-testid="workbench-need"]', '--timeout', '15000');
    await run('shot');
    await run('click', '--selector', '[data-testid="workbench-need"]');
    await run('wait', '--selector', '.command-approval-allow-once-button', '--timeout', '15000');
    await run('click', '--selector', '.command-approval-allow-once-button');
    // 在总览就地批准，不跳回对话；脚本走完说明命令已放行，Agent 也收了尾。
    await until(needs, list => list.length === 0, '批准后没有待办');
    await until(async () => model.remaining(), left => left['#清理'] === 0, '批准后 Agent 做完', 60_000);
  });

  await evidence.check('用户说全都同意：核对清单确认一次，按推荐项记为用户的决定，原对话接着做', async () => {
    await startNewConversation();
    await send('#配图 给出封面配图的方案。');
    await until(needs, list => list.length === 1, '配图方案计入一件');
    await startNewConversation();
    await send('#一并处理 全都同意，帮我处理掉。');
    await run('wait', '--selector', '[data-testid="workbench-batch"]', '--timeout', '60000');
    assert.match(await evaluate(`return document.querySelector('[data-testid="workbench-batch"]').innerText;`), /封面配图用哪一种[^]*照片/u);
    assert.equal((await needs()).length, 1, '确认之前什么都没有改');
    await run('shot');
    await run('click', '--selector', '[data-testid="workbench-batch-confirm"]');
    await until(needs, list => list.length === 0, '确认后没有待办');
    await until(async () => model.remaining(), left => left['#配图'] === 0 && left['#一并处理'] === 0, '两段对话都收到结果', 60_000);
  });

  await evidence.check('Agent 提问也计入一件，点开回到那段对话作答', async () => {
    await startNewConversation();
    await send('#提问 写一份报告。');
    await waitForText('这份报告主要给谁看', 60_000);
    await openWorkbench();
    const [need] = await until(needs, list => list.length === 1, '提问计入一件');
    evidence.json('question-need', need);
    await run('wait', '--selector', '[data-testid="workbench-need"]', '--timeout', '15000');
    await run('shot');
    await run('click', '--selector', '[data-testid="workbench-need"]');
    await waitForText('这份报告主要给谁看', 15_000);
    await run('shot');
  });
  assert.deepEqual(model.errors, []);
} catch (error) {
  failed = error;
  if (!(error instanceof assert.AssertionError)) evidence.error(error);
  await run('shot').catch(() => undefined);
  // 对话窗口没有跟上时，先分清是没去读，还是读了没显示。
  evidence.json('renderer-state', await evaluate(`const { useInteractiveRunStore } = await import('/apps/renderer/domains/conversation/features/interactive-run/store/interactiveRunStore.ts');
    const { useAssistantStore } = await import('/apps/renderer/domains/conversation/store/assistantStore.ts');
    const id = useAssistantStore().activeConversationId; const store = useInteractiveRunStore();
    return { visibility: document.visibilityState, id, snapshot: JSON.stringify(id ? store.snapshotFor(id) ?? null : null), transport: id ? store.hasTransport(id) : null };`).catch(String));
} finally {
  evidence.json('model', { remaining: model.remaining(), errors: model.errors });
  try { evidence.json('teardown', await test.finish({ clean: !failed })); }
  catch (error) { failed ??= error; evidence.error(error); }
  await model.stop();
  console.log(JSON.stringify(evidence.finish()));
}
if (failed) throw failed;

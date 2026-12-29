import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { acceptance } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';
import { startDeterministicOpenAiChatServer } from '../shell-tool/harness/deterministicOpenAiChatServer.mjs';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';

/**
 * 运行中对话的界面回归：只把外部模型换成本机回环脚本，Agent、工具、持久化、SSE 与 Renderer 全走真实链路。
 * 覆盖用户实际遇到过的几类问题：长轮次运行中切走再切回（骨架停住、用时从 0 算）、向上滚后的回到底部按钮、
 * 两篇同时运行时来回切换、本轮结束收起过程时的列表重排、命令等批准时切走再切回，以及改过文档的运行被暂停时
 * 尾部状态行与改动尾注叠在一起。全程 Renderer 不得出现异常。
 */
const evidence = createEvidence('conversation-live-run', { files: [
  'scripts/e2e/conversation-live/live-run.acceptance.mjs',
  'scripts/e2e/shell-tool/harness/deterministicOpenAiChatServer.mjs',
] });
const json = JSON.stringify;

// list_files 不需要审批、执行快；每次换 limit，避免被当成同一调用反复执行。
const listCalls = (prefix, count, hold) => Array.from({ length: count }, (_, index) => ({
  kind: 'tool_call', id: `${prefix}-${index}`, name: 'list_files',
  arguments: { kind: 'fixed', value: { limit: (index % 150) + 1 } },
  ...(hold && hold.at === index ? { hold: hold.id } : {}),
}));
const finish = id => ({ kind: 'assistant_text', id, content: id });
const FIRST_TURN = 40;
// 第二轮的工具行要多于历史尾页（80 行），这样切回时这一轮的用户消息不在已加载窗口里。
const LONG_TURN = 100;
const APPROVAL_COMMAND = 'mkdir live-approval-dir && rm -r live-approval-dir';
const PAUSED_DOCUMENT = '暂停前写好的文档';
const server = await startDeterministicOpenAiChatServer({ sessions: {
  'live-a': [
    ...listCalls('a1', FIRST_TURN), finish('live-a-turn-1-finished'),
    ...listCalls('a2', LONG_TURN, { at: LONG_TURN - 5, id: 'a2-running' }), finish('live-a-turn-2-finished'),
  ],
  'live-b': [...listCalls('b1', 40, { at: 30, id: 'b1-running' }), finish('live-b-turn-1-finished')],
  // 本对话目录里的普通文件删除和改名都免审批，递归删除目录仍要用户批准；只删测试实例自己刚建的空目录。
  'live-c': [
    ...listCalls('c1', 5),
    { kind: 'tool_call', id: 'c-approval', name: 'shell', arguments: { kind: 'fixed', value: { command: APPROVAL_COMMAND } } },
    finish('live-c-approved-finished'),
  ],
  // 先写一份文档，再停在下一次模型调用上等用户暂停；暂停会中断这次调用，恢复后重新请求，拿到下一步的收尾。
  'live-d': [
    {
      kind: 'tool_call', id: 'd-write', name: 'write_file',
      arguments: { kind: 'fixed', value: { locator: `workspace:/${PAUSED_DOCUMENT}.md`, content: `# ${PAUSED_DOCUMENT}\n\n暂停前写入。` } },
    },
    { kind: 'tool_call', id: 'd-held', name: 'list_files', arguments: { kind: 'fixed', value: { limit: 1 } }, hold: 'd-pause' },
    finish('live-d-resumed-finished'),
  ],
} });

const test = acceptance(`conversation-live-${process.pid}`, { evidence });
const { run } = test;
const evaluate = async code => (await run('eval', `(async()=>{${code}})()`)).value;
const VIEWPORT = '.conversation-host-viewport';
const BUTTON = '.panel-footer .scroll-to-bottom-btn';
// 浏览器在一帧内没送完 ResizeObserver 通知时打印的提示，不是应用异常；单独计数留证。
const BENIGN = /ResizeObserver loop completed with undelivered notifications/u;

async function until(read, accepts, label, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await read();
    if (accepts(last)) return last;
    await delay(150);
  }
  assert.fail(`${label}: ${json(last)?.slice(0, 600)}`);
}

/** 探针单次 wait 最长 60 秒；一轮上百步可能更久，这里自己轮询正文。 */
const waitForText = (text, timeout) => until(
  () => evaluate(`return document.body.innerText.includes(${json(text)});`), Boolean, `等待正文出现 ${text}`, timeout,
);

// 截图时短动画已经结束。只记录整条消息的入场，工具状态和流式文字有自己的动效。
const observeMessageEntries = () => evaluate(`
  window.messageEntries = [];
  document.addEventListener('animationstart', event => {
    if (event.animationName !== 'conversation-message-slide-up-fade-in') return;
    window.messageEntries.push({
      id: event.target.dataset.conversationMessageId,
      type: [...event.target.classList].find(name => name.startsWith('message-type-')),
    });
  });
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
`);

async function uiRef(label, role, within) {
  const { entries } = await run('snapshot', '--json', '--role', role, '--max-lines', '180', ...(within ? ['--within', within] : []));
  const found = entries.filter(entry => entry.role === role && (typeof label === 'string' ? entry.name === label : label.test(entry.name)));
  assert.equal(found.length, 1, `${role} ${label}: ${json(entries).slice(0, 600)}`);
  return found[0].ref;
}

const postJson = (route, payload) => evaluate(`const session=await window.electronAPI.invoke('api:get-port');const r=await fetch('http://127.0.0.1:'+session.port+${json(route)},{method:'POST',headers:{'content-type':'application/json','x-api-token':session.token},body:${json(json(payload))}});const data=await r.json();if(!r.ok)throw new Error(JSON.stringify(data));return data;`);

async function registerModel(sessionId) {
  const name = `Live ${sessionId}`;
  await postJson('/api/v1/custom-api-onboarding/models', {
    api_format: 'openai_compatible', provider_name: name, base_url: server.apiBaseFor(sessionId),
    api_key: 'fixture-key', endpoint_model_id: name, display_name: name,
    context_window_tokens: 64000, max_output_tokens: 2048, supports_image_input: false,
  });
  return name;
}

async function selectModel(name) {
  await run('click', await uiRef(/^选择选项(?::|$)/u, 'button', '.ai-assistant-input'));
  await run('click', await uiRef(name, 'option', '.select-options[role="listbox"]'));
}

async function send(text) {
  await run('click', '--selector', '.ai-assistant-input .ProseMirror[contenteditable="true"]');
  await run('type', text);
  await run('click', await uiRef('发送', 'button', '.ai-assistant-input'));
}

async function startNewConversation() {
  await run('click', '--selector', '.sidebar-fixed-top .sidebar-entry, .project-nav-create-button');
  // 编辑框在旧对话里也在。另一篇正在运行时，要等到换成新对话（发送按钮不在运行态）再往下走，
  // 否则机器忙时会对着仍在运行的旧对话点模型选择器，菜单打不开。
  await run('wait', '--expr', `Boolean(document.querySelector('.ai-assistant-input .ProseMirror[contenteditable="true"]'))
    && Boolean(document.querySelector('.ai-assistant-input .send-button:not(.is-running)'))`);
}

const readView = () => evaluate(`
  const [{ useAssistantStore }, { useMessageWindowStore }] = await Promise.all([
    import('/apps/renderer/domains/conversation/store/assistantStore.ts'),
    import('/apps/renderer/domains/conversation/message-window/store/messageWindowStore.ts'),
  ]);
  const viewport = document.querySelector(${json(VIEWPORT)});
  const elapsed = document.querySelector('.run-status-row__time')?.textContent?.trim() ?? null;
  return {
    conversationId: useAssistantStore().activeConversationId,
    windowConversationId: useMessageWindowStore().conversationId,
    windowStatus: useMessageWindowStore().status,
    skeleton: document.querySelectorAll('.history-loading-state').length,
    rendered: document.querySelectorAll('[data-conversation-message-id]').length,
    distance: viewport ? Math.round(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop) : null,
    button: Boolean(document.querySelector(${json(BUTTON)})),
    elapsed, sampledAt: Date.now(),
  };`);

/** 状态行用时：“N秒”或“M分钟N秒”。 */
function elapsedSeconds(text) {
  const match = /^(?:(\d+)分钟)?(\d+)秒$/u.exec(text ?? '');
  assert.ok(match, `状态行用时格式: ${text}`);
  return Number(match[1] ?? 0) * 60 + Number(match[2]);
}

let logCursor;
const rendererErrors = { benign: 0, entries: [] };
async function assertRendererClean(phase) {
  const result = await run('logs', '--source', 'renderer', '--level', 'error', ...(logCursor === undefined ? [] : ['--since', String(logCursor)]));
  logCursor = result.cursor;
  for (const entry of result.entries ?? []) {
    if (BENIGN.test(entry.text)) rendererErrors.benign += 1;
    else rendererErrors.entries.push({ phase, text: entry.text.slice(0, 2000) });
  }
  assert.deepEqual(rendererErrors.entries, [], `${phase}：Renderer 出现异常`);
}

/** 切到一篇对话：限时内必须从骨架换成正文，窗口归属当前对话。 */
async function switchTo(conversationId, label) {
  await run('open', conversationId);
  const state = await until(readView, view => view.conversationId === conversationId
    && view.windowConversationId === conversationId && view.windowStatus === 'ready'
    && view.skeleton === 0 && view.rendered > 0, `${label}：切换后正文出现`, 5_000);
  await assertRendererClean(label);
  return state;
}

let failed;
try {
  // CI 在上一步专门构建了开发版 Desktop。这里再判定过期，说明期间有步骤改了源码（例如测试改写受跟踪的文件），
  // 静默重建会改写共享的 dist、和同时运行的步骤冲突，所以 CI 里只读、直接报 BUILD_STALE。本机手动运行仍自动构建。
  await run('up', '--size', '1440x1000', ...(process.env.CI ? ['--no-build'] : []));
  await evidence.check('状态行跨分钟的用时可按真实秒数核对', async () => {
    // 走状态行实际使用的格式化与语言目录；快机器也覆盖跨分钟，不额外等待一分钟。
    const labels = await evaluate(`
      const { formatConversationDuration } = await import('/apps/renderer/domains/conversation/functions/formatConversationDuration.ts');
      const { useConversationLocalization } = await import('/apps/renderer/domains/conversation/ui/useConversationLocalization.ts');
      const { conversationMessage } = useConversationLocalization();
      return [59, 60, 61].map(seconds => formatConversationDuration(seconds * 1000, conversationMessage));
    `);
    assert.deepEqual(labels.map(elapsedSeconds), [59, 60, 61]);
    evidence.json('elapsed-minute-boundary', labels);
  });
  const [modelA, modelB, modelC, modelD] = [
    await registerModel('live-a'), await registerModel('live-b'), await registerModel('live-c'), await registerModel('live-d'),
  ];
  // 自动标题会用同一个模型另发一次请求，回环脚本按会话严格计步，不能应答；本场景不验标题，关掉这项用户设置。
  await evaluate(`const { useConversationTitleSettingsStore } = await import('/apps/renderer/domains/conversation/features/conversation-title/store/conversationTitleSettingsStore.ts');
    useConversationTitleSettingsStore().setAutomaticTitleEnabled(false);`);
  await run('reload');
  await assertRendererClean('启动');

  let conversationA;
  await evidence.check('第一篇：一轮 40 步跑完后再开一轮 100 步的长轮次，停在运行中', async () => {
    await startNewConversation();
    await selectModel(modelA);
    await send('#live-a 第一轮：列出项目文件。');
    await waitForText('live-a-turn-1-finished', 120000);
    conversationA = (await readView()).conversationId;
    assert.ok(conversationA, '第一篇对话已创建');
    await send('#live-a 第二轮：再列一遍。');
    await server.waitUntilHeld('live-a', 'a2-running');
    await assertRendererClean('第一篇长轮次运行中');
  });

  let conversationB;
  await evidence.check('第二篇：另开对话同时运行，停在运行中', async () => {
    await startNewConversation();
    await selectModel(modelB);
    await send('#live-b 列出项目文件。');
    await server.waitUntilHeld('live-b', 'b1-running');
    conversationB = await until(readView, view => view.conversationId && view.conversationId !== conversationA, '第二篇对话已创建')
      .then(view => view.conversationId);
    await assertRendererClean('第二篇运行中');
  });

  await evidence.check('切回仍在运行的长轮次：正文限时出现，状态行用时按这一轮真实开始时间算', async () => {
    const view = await switchTo(conversationA, '切回第一篇');
    const sample = await until(readView, next => next.elapsed !== null, '状态行出现');
    const shown = elapsedSeconds(sample.elapsed);
    // 这一轮至少从模型服务收到它的第一次请求时就已开始。不用点发送之前的时刻：机器繁忙时输入与点击本身
    // 就要好几秒，会把实际用时多算，曾在全量 CI 里误报（状态行 16 秒、按发送前算 20 秒）。
    const secondTurnFirstRequest = server.observations()
      .find(row => row.sessionId === 'live-a' && row.sequence === FIRST_TURN + 1);
    assert.ok(secondTurnFirstRequest, '第二轮已向模型发出第一次请求');
    // 在 Renderer 读到状态行的同一刻取样，探针返回结果的耗时不属于这个读数。
    const actual = Math.floor((sample.sampledAt - secondTurnFirstRequest.receivedAt) / 1000);
    evidence.json('elapsed-after-switch', { view, shown, actual, sampledAt: sample.sampledAt, firstRequestAt: secondTurnFirstRequest.receivedAt });
    // 状态行按秒刷新、取整，机器忙时还会晚一拍（实测比这个下界少 1 秒），留 3 秒；从 0 开始算会远小于实际用时。
    assert.ok(shown >= actual - 3, `状态行用时 ${shown} 秒，这一轮至少已跑 ${actual} 秒`);
    await run('shot');
  });

  await evidence.check('向上滚动后出现回到底部按钮，点击后回到底部且按钮消失', async () => {
    await run('scroll', '--selector', VIEWPORT, '--dy=-2400');
    const scrolled = await until(readView, view => view.distance > 400, '离开底部');
    assert.equal(scrolled.button, true, `离底 ${scrolled.distance}px 时应显示回到底部按钮`);
    await run('shot');
    await run('click', '--selector', BUTTON);
    const back = await until(readView, view => view.distance <= 4, '回到底部');
    assert.equal(back.button, false, '回到底部后按钮应隐藏');
    await assertRendererClean('回到底部');
  });

  await evidence.check('两篇都在运行时来回切换 6 次，每次限时出现正文', async () => {
    for (let round = 0; round < 3; round += 1) {
      await switchTo(conversationB, `第 ${round + 1} 轮切到第二篇`);
      await switchTo(conversationA, `第 ${round + 1} 轮切回第一篇`);
    }
  });

  await evidence.check('停在中段阅读时本轮结束并收起过程：列表重排无异常，按钮与离底距离一致', async () => {
    await run('scroll', '--selector', VIEWPORT, '--dy=-1600');
    await until(readView, view => view.distance > 400, '离开底部');
    server.release('live-a', 'a2-running');
    await waitForText('live-a-turn-2-finished', 60000);
    // 与产品阈值一致：离底超过 200px 才显示按钮。收起过程会让列表变短、视口被夹回底部，按钮靠随后的
    // 滚动事件重算；全量并发时这一拍可能晚于固定的 800ms，所以等两者一致，5 秒内仍不一致才算按钮卡住。
    const view = await until(readView, next => next.button === (next.distance > 200), '收起过程后按钮与离底距离一致', 5_000);
    evidence.json('after-fold', view);
    await assertRendererClean('收起过程后');
    await run('shot');
  });

  await evidence.check('第二篇结束后切回，正文完整且无异常', async () => {
    server.release('live-b', 'b1-running');
    await switchTo(conversationB, '切到已结束的第二篇');
    await waitForText('live-b-turn-1-finished', 60000);
    await assertRendererClean('第二篇结束');
  });

  await evidence.check('已结束的长轮次：展开过程后停在开头原地收起，列表同步到收起后的行', async () => {
    await switchTo(conversationA, '切回已结束的第一篇');
    const readFolds = () => evaluate(`return [...document.querySelectorAll('.turn-work-fold')].map(node => node.getAttribute('aria-expanded'));`);
    // 第二轮的“已工作”是最后一个折叠行；展开后它的 100 步过程把最终回答推到视口下方很远。
    const toggleLastFold = async () => {
      const { entries } = await run('snapshot', '--json', '--role', 'button', '--max-lines', '400');
      const folds = entries.filter(entry => entry.role === 'button' && /^已工作/u.test(entry.name));
      assert.equal(folds.length, 2, `两轮各有一个折叠行: ${json(folds)}`);
      await run('click', folds[1].ref);
    };
    await until(readFolds, folds => folds.length === 2 && folds.every(state => state === 'false'), '两轮都已收起');
    await toggleLastFold();
    const expanded = await until(readView, view => view.rendered > 20, '展开后过程行出现');
    assert.deepEqual(await readFolds(), ['false', 'true']);
    // 收起前最终回答不在渲染范围内，才是用户“停在过程开头点收起”的情形。
    assert.ok(expanded.distance > 1500, `展开后离底 ${expanded.distance}px，最终回答应在视口下方`);
    // 已结束的对话同样要有回到底部按钮，不只是运行中。
    await until(readView, view => view.button, `展开后离底 ${expanded.distance}px 应显示回到底部按钮`, 3_000);
    await run('shot');
    await toggleLastFold();
    const collapsed = await until(readView, view => view.rendered > 0 && view.rendered <= 8, '收起后只剩两轮的消息、折叠行与回答');
    evidence.json('fold-toggle', { expanded, collapsed });
    await waitForText('live-a-turn-2-finished', 5_000);
    await assertRendererClean('展开后原地收起');
  });

  await evidence.check('命令等批准时切走再切回，审批卡仍在；点“允许本次”后本轮继续跑完', async () => {
    await startNewConversation();
    await selectModel(modelC);
    await send('#live-c 删掉一个临时文件夹。');
    // 发送按钮按下后才开始计时的下界；真实开始只会更早。
    const sentAt = Date.now();
    const readApproval = () => evaluate(`return document.querySelector('.command-approval-panel .command-approval-command')?.textContent?.trim() ?? null;`);
    await until(readApproval, command => command === APPROVAL_COMMAND, '审批卡出现', 60_000);
    const conversationC = (await readView()).conversationId;
    // 这里等的是时间本身：先让本轮停在等批准上几秒，切回后若从头计时，与实际用时的差会超出容差。
    await delay(6_000);
    await switchTo(conversationA, '等批准时切到第一篇');
    await switchTo(conversationC, '切回等批准的对话');
    await until(readApproval, command => command === APPROVAL_COMMAND, '切回后审批卡仍在', 5_000);
    // 用户报告用时从头算的那篇正停在等批准；等批准期间照常计时，切回后也按本轮开始时间算。
    const sample = await until(readView, view => view.elapsed !== null, '状态行出现');
    const shown = elapsedSeconds(sample.elapsed);
    const actual = Math.floor((sample.sampledAt - sentAt) / 1000);
    evidence.json('elapsed-awaiting-approval', { shown, actual });
    assert.ok(shown >= actual - 3, `等批准时状态行用时 ${shown} 秒，这一轮实际已跑 ${actual} 秒`);
    await run('shot');
    await run('click', '--selector', '.command-approval-allow-once-button');
    await waitForText('live-c-approved-finished', 60_000);
    await until(readApproval, command => command === null, '批准后审批卡收起', 5_000);
    await assertRendererClean('批准后');
  });

  await evidence.check('改过文档的运行被暂停：尾部只显示“已暂停”，恢复并跑完后才列出改过的文档', async () => {
    // 改动清单只列项目里的文档，这一篇要在项目里开。
    await run('click', await uiRef('打开项目', 'button', '.sidebar-project-list'));
    await startNewConversation();
    await selectModel(modelD);
    await observeMessageEntries();
    await send('#live-d 写一份文档。');
    await server.waitUntilHeld('live-d', 'd-pause');
    await run('click', await uiRef('暂停', 'button', '.ai-assistant-input'));
    const readTail = () => evaluate(`
      const status = document.querySelector('.conversation-visual-row__run-status');
      const note = document.querySelector('.conversation-visual-row__tail-line .run-document-changes-note');
      return { status: status?.querySelector('[data-run-status-text]')?.textContent?.trim() ?? null, note: note?.textContent?.replace(/\\s+/gu, ' ').trim() ?? null };`);
    await until(readTail, tail => tail.status === '已暂停', '暂停后状态行显示已暂停', 20_000);
    // 暂停后改动清单就能读到（修复前尾注在这段时间里出现并压在状态行上）；等它足够读完再看。
    await delay(3_000);
    const paused = await readTail();
    evidence.json('tail-while-paused', paused);
    await run('shot', '--selector', '.conversation-visual-row__tail-line', '--pad', '24');
    assert.equal(paused.status, '已暂停');
    assert.equal(paused.note, null, `暂停时不应显示改动尾注：${paused.note}`);
    server.release('live-d', 'd-pause');
    await run('click', await uiRef('恢复', 'button', '.ai-assistant-input'));
    await waitForText('live-d-resumed-finished', 60_000);
    const finished = await until(readTail, tail => tail.status === null && tail.note !== null, '跑完后状态行释放、尾注出现', 10_000);
    evidence.json('tail-after-finish', finished);
    assert.match(finished.note, new RegExp(`已修改《${PAUSED_DOCUMENT}`, 'u'));
    await run('shot', '--selector', '.conversation-visual-row__tail-line', '--pad', '24');
    await assertRendererClean('暂停后恢复');
  });
  await evidence.check('首次发送、工具调用和回答各入场一次，重新打开历史不再入场', async () => {
    const live = await evaluate('return window.messageEntries;');
    // 重载后没有本次运行的实时缓存，第二篇还会走已加载视图下的异步历史回填。
    await run('reload');
    const reducedMotion = await observeMessageEntries();
    await switchTo(conversationA, '直接打开历史对话');
    await waitForText('live-a-turn-2-finished', 5_000);
    await switchTo(conversationB, '切换历史对话');
    await waitForText('live-b-turn-1-finished', 5_000);
    await run('shot', '--selector', VIEWPORT);
    const history = await evaluate('return window.messageEntries;');
    evidence.json('message-entries', { reducedMotion, live, history });
    assert.deepEqual(history, [], '历史回填时已有消息不应重复入场');
    if (reducedMotion) {
      assert.deepEqual(live, []);
    } else {
      for (const kind of ['user_input', 'tool_calls', 'final_answer']) {
        assert.equal(live.filter(entry => entry.type === `message-type-${kind}`).length, 1, kind);
      }
    }
  });
  server.assertComplete();
} catch (error) {
  failed = error;
  if (!(error instanceof assert.AssertionError)) evidence.error(error);
  await run('shot').catch(() => undefined);
} finally {
  evidence.json('renderer-errors', rendererErrors);
  evidence.json('model-requests', server.observations().map(({ sessionId, sequence, state }) => ({ sessionId, sequence, state })));
  try { evidence.json('teardown', await test.finish({ clean: !failed })); }
  catch (error) { failed ??= error; evidence.error(error); }
  await server.close();
  console.log(JSON.stringify(evidence.finish()));
}
if (failed) throw failed;

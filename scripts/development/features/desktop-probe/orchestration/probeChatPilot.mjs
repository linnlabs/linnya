import { cpSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startDeterministicOpenAiChatServer } from '../../../../e2e/shell-tool/harness/deterministicOpenAiChatServer.mjs';
import { waitFor } from '../infrastructure/cdpClient.mjs';
import { exerciseChatAttachments } from './probeChatAttachments.mjs';
import { exploreChatFrontier } from './probeChatFrontier.mjs';
import { exerciseChatHistory } from './probeChatHistory.mjs';
import { exerciseLiveChat, liveSessions } from './probeChatLive.mjs';
import { prepareChatReplay, exerciseChatReplay, exerciseChatMedia, interceptChatMedia } from './probeChatReplay.mjs';
import { answer, composer, prepareChatPage, registerChatModel, tool } from './probeChatSeed.mjs';
import { requireSyntheticClone } from './probeOverviewFixture.mjs';

export async function prepareChatClone(clone, projectId, { setup, traverse }) {
  requireSyntheticClone(clone);
  const { root, dataClone } = clone;
  // 首次使用引导由空目录触发。只移走本副本的合成模型，既不改种子也不调用任何供应商。
  if (setup) renameSync(join(root, 'workspace', 'Models'), join(root, 'workspace', 'seed-models'));
  // 种子是开发探针的分离目录：资产字节与准入标记归 AppData。绝不克隆 profile 或已过期端口的凭据。
  for (const name of ['.linnya-development-data.json', 'ConversationAttachments']) {
    cpSync(join(dataClone.source, '..', '_dev_data', name), join(root, '_dev_data', name), { recursive: true });
  }
  if (traverse) await prepareChatReplay(clone, projectId);
}

const history = 'Tide-History';
const pause = [
  tool('write', 'write_file', { locator: 'workspace:/测站摘要.md', content: '合成水位摘要。' }),
  { ...tool('holding', 'list_files', { limit: 1 }), hold: 'pause' },
  answer('resumed', '已完成测站摘要。'),
];

async function checkFold(run, seed) {
  run.setSurface('已结束的长过程');
  const read = () => run.evaluate(`(() => {
    const view = document.querySelector('.conversation-host-viewport');
    return { expanded: document.querySelector('.turn-work-fold')?.getAttribute('aria-expanded'),
      distance: Math.round(view.scrollHeight - view.clientHeight - view.scrollTop),
      button: !!document.querySelector('.panel-footer .scroll-to-bottom-btn'),
      rows: document.querySelectorAll('[data-conversation-message-id]').length };
  })()`);
  await run.openDocument(seed.chat.fold, '打开核对目录');
  await run.match(`document.querySelector('.turn-work-fold')?.getAttribute('aria-expanded') === 'false'`, '长过程就绪');
  const initial = await read();
  const toggle = label => run.action(label, 'click', { selector: '.turn-work-fold' });
  const result = await toggle('展开 48 步过程');
  await run.match(`document.querySelectorAll('[data-conversation-message-id]').length > 12`, '过程展开');
  const deadline = performance.now() + 3000;
  let expanded = await read();
  while ((!expanded.button || expanded.distance <= 200) && performance.now() < deadline) {
    await sleep(100);
    expanded = await read();
  }
  const pass = expanded.distance > 200 && expanded.button;
  run.check('business-assertion', '原地展开离底超过 200 px 时可回到底部', pass, { initial, expanded });
  run.verify(result, pass);
  await run.checkpoint('展开后离底');
  await toggle('原位收起过程');
  const collapsed = await read();
  run.check('round-trip', '收起后回到尾页', collapsed.distance <= 1 && !collapsed.button && collapsed.rows === initial.rows, { initial, collapsed });
}

async function checkPause(run, server) {
  run.setSurface('在写入后暂停和恢复');
  const click = (label, selector) => run.action(label, 'click', { selector });
  await click('从标题栏新建对话', '.app-header-right [aria-label=新对话]');
  await run.action('填写写作请求', 'type', { selector: composer }, { text: '写一份测站摘要。' });
  await click('发送写作请求', '.send-button[aria-label=发送]');
  await waitFor(() => server.observations().some(item => item.state === 'held'), '写入后停在回环请求', 10000);
  await run.checkpoint('写入成功，下一步进行中');
  const tail = () => run.evaluate(`(() => {
    const status = document.querySelector('.conversation-visual-row__run-status [data-run-status-text]');
    const note = document.querySelector('.conversation-visual-row__tail-line .run-document-changes-note');
    const box = node => node && ['x','y','width','height'].map(key => node.getBoundingClientRect()[key]);
    return { status: status?.textContent.trim() ?? null, note: note?.innerText ?? null, statusBox: box(status), noteBox: box(note) };
  })()`);
  const pausedAction = await click('暂停写作', '.send-button[aria-label=暂停]');
  await waitFor(async () => (await tail()).status === '已暂停', '暂停完成', 10000);
  // 改动清单异步读取，在回归场景同样的三秒观察窗口结束时再检查两块文字的位置。
  await sleep(3000);
  const paused = await tail();
  run.check('business-assertion', '暂停时状态与改动尾注互斥', !paused.note && paused.status === '已暂停', paused);
  run.verify(pausedAction, !paused.note);
  await run.checkpoint('暂停后改动清单已结算');
  server.release(history, 'pause');
  const resume = await click('恢复写作', '.send-button[aria-label=恢复]');
  await waitFor(() => run.evaluate(`document.body.innerText.includes('已完成测站摘要')`), '写作结束', 10000);
  const finished = await tail();
  const pass = !finished.status && finished.note?.includes('测站摘要');
  run.check('business-assertion', '恢复后只显示改动尾注', pass, finished);
  run.verify(resume, pass);
  await run.checkpoint('恢复后改动尾注');
}

export async function exploreChat(options) {
  const { cdp, run, seed, regression, check, fixtureChecks, branch } = options;
  // 在副本上读取手册的真实段落身份，短引用必须能走到文档内的目标段落。
  const ref = !regression && await run.evaluate(`(async () => {
    const { getWorkspaceReferenceContentPort } = await import('/apps/renderer/shared/ports/workspaceReferenceContentPort.ts');
    const { generateRefId } = await import('/apps/renderer/shared/utils/refIdGenerator.ts');
    const ids = await getWorkspaceReferenceContentPort().getMarkdownRootBlockIds(${JSON.stringify(seed.chat.document)});
    if (!ids[1]) throw new Error('缺少手册正文');
    return generateRefId(ids[1]);
  })()`);
  const sessions = regression ? { ...liveSessions, [history]: pause } : {
    [history]: [answer('again', '复核成功。'), answer('repeat', `二次复核成功。参见 [${ref}@${seed.chat.document}]。`)],
  };
  const server = await startDeterministicOpenAiChatServer({ sessions });
  try {
    // 分叉只复用模型 ID。本次回环服务重绑地址、重新写入合成密钥后再从 Host 加载选择器。
    await registerChatModel(cdp, server, history, true);
    if (regression) for (const key of Object.keys(liveSessions)) await registerChatModel(cdp, server, key);
    await prepareChatPage(cdp);
    if (regression) {
      await check('长过程折叠', () => checkFold(run, seed));
      await check('写入后暂停', () => checkPause(run, server));
      await exerciseLiveChat(options, server);
    } else {
      run.startFrontier();
      const stopIntercept = await interceptChatMedia(options);
      try {
        if (branch === 1) {
          await exerciseChatAttachments(options);
          await check('调查回放', () => exerciseChatReplay(options));
          await check('年鉴与图片回放', () => exerciseChatMedia(options));
          await exerciseChatHistory(options);
        }
        await exploreChatFrontier(options);
      } finally {
        await stopIntercept();
      }
    }
  } finally {
    fixtureChecks.push({ branch, label: '回环请求', observations: server.observations().map(({ sessionId, sequence, responseKind, state }) => ({ sessionId, sequence, responseKind, state })) });
    await server.close();
  }
}

export async function exploreChatSetup(run, seed, check) {
  run.startFrontier();
  run.setSurface('未配置模型的新用户');
  await check('从空模型目录进入配置', async () => {
    await run.openDocument(seed.chat.report, '未配置时打开既有会话');
    const selector = '.ai-assistant-input__model-setup-overlay';
    await run.match(`!!document.querySelector('${selector}')`, '输入栏配置引导');
    const action = await run.action('前往配置模型', 'click', { selector });
    const opened = await run.evaluate('!!document.querySelector(".settings-modal-overlay")');
    run.check('business-assertion', '无模型时点击引导打开设置', opened, { opened });
    run.verify(action, opened);
    await run.action('关闭模型配置', 'press', undefined, { key: 'Escape' });
  });
}

import { DatabaseSync } from 'node:sqlite';
import { startDeterministicOpenAiChatServer } from '../../../../e2e/shell-tool/harness/deterministicOpenAiChatServer.mjs';
import { evaluate, waitFor } from '../infrastructure/cdpClient.mjs';
import { performAction } from './probeActions.mjs';
import { openWorkspaceObject } from './probeOpen.mjs';
import { reloadProbePage } from './probePage.mjs';
import { pasteSampleImage } from './probeSampleImage.mjs';

export const tool = (id, name, value) => ({ kind: 'tool_call', id, name, arguments: { kind: 'fixed', value } });
export const answer = (id, content) => ({ kind: 'assistant_text', id, content });
export const composer = '.ai-assistant-input .ProseMirror[contenteditable="true"]';
export const modelTrigger = '.input-footer-model-trigger';
export const sourceName = '潮位手册.md';
const locator = `workspace:/${sourceName}`;

// 脚本只能指向本进程持有的回环端口。与运行回归共用正式接入链路，不在界面里直接写模型状态。
export async function registerChatModel(cdp, server, key, update = false) {
  const provider = {
    api_format: 'openai_compatible', provider_name: key, base_url: server.apiBaseFor(key),
    api_key: 'fixture-key',
  };
  const model = update ? { ...provider, current_provider_name: key } : {
    ...provider, endpoint_model_id: key, display_name: key,
    context_window_tokens: 64000, max_output_tokens: 8192, supports_image_input: true,
  };
  await evaluate(cdp, `(async () => {
    const { port, token } = await window.electronAPI.invoke('api:get-port');
    const response = await fetch('http://127.0.0.1:' + port + '/api/v1/custom-api-onboarding/${update ? 'providers' : 'models'}', {
      method: '${update ? 'PUT' : 'POST'}', headers: { 'content-type': 'application/json', 'x-api-token': token }, body: ${JSON.stringify(JSON.stringify(model))},
    });
    if (!response.ok) throw new Error('注册合成模型失败 ' + response.status);
  })()`);
}

const rich = '### 潮位记录\n\n站点 | 水位\n---|---\n北岸 | 3\n南岸 | 5\n\n```js\nconst levels = [3, 5]\n```\n\n$$\n\\frac{3+5}{2}=4\n$$\n\n[打开手册](workspace:/潮位手册.md)\n\n读数来源';
const days = Array.from({ length: 10 }, (_, i) => `第 ${i + 1} 次复核`);
const seedSteps = [
  ...Array.from({ length: 48 }, (_, i) => tool(`index-${i}`, 'list_files', { limit: i + 1 })),
  answer('fold', '目录核对完毕。'),
  tool('read', 'read_file', { locator }),
  { ...answer('report', rich), reasoning: '先比较两站的读数，再用算术平均值汇总。', citeToolResult: 'read' },
  tool('missing', 'read_file', { locator: 'workspace:/不存在的记录.md' }), answer('failed', '没有找到旧记录。'),
  answer('photo', '已收到三色分区图。'),
  ...days.map((label, index) => answer(`day-${index}`, `${label}已完成。\n\n` +
    Array.from({ length: index === 5 ? 90 : 3 }, (_, line) => `样本 ${line + 1} 的两次读数差为 ${index} 毫米。`).join('\n\n'))),
];

export async function prepareChatPage(cdp) {
  await reloadProbePage(cdp, { toy: false });
  // 自动标题是并行的辅助请求，不属于当前模型脚本。使用设置页公开动作保留真实的首条消息标题。
  await evaluate(cdp, `(async () => {
    const { useConversationTitleSettingsStore } = await import('/apps/renderer/domains/conversation/features/conversation-title/index.ts');
    useConversationTitleSettingsStore().setAutomaticTitleEnabled(false);
  })()`);
}

export async function createChatSeed(cli, session, project, cdp) {
  await cli('tools', 'call', 'write_file', '--project', project, '--args-json', JSON.stringify({ locator, content: '# 两站水位\n\n北岸 3 米，南岸 5 米。' }));
  const db = new DatabaseSync(session.workspaceDb, { readOnly: true });
  const server = await startDeterministicOpenAiChatServer({ sessions: { 'Tide-History': seedSteps } });
  const input = (command, selector, fields) => performAction(cdp, { command, target: selector && { selector }, isolatedClipboard: true, ...fields });
  const click = selector => input('click', selector);
  const wait = (expression, label, ms = 8000) => waitFor(() => evaluate(cdp, expression), label, ms);
  try {
    const document = db.prepare('SELECT id FROM workspace_nodes WHERE project_id = ? AND name = ?').get(project, sourceName).id;
    await registerChatModel(cdp, server, 'Tide-History');
    await prepareChatPage(cdp);
    // 引文短码由实际来源登记生成，不能在回答中写一个看起来像来源的占位符。
    await openWorkspaceObject(cdp, session, document);
    await wait('!!document.querySelector(".root-block-outer:nth-child(2) .content")', '手册正文');
    await click('.root-block-outer:nth-child(2) .content');
    await input('press', null, { key: 'Enter' });
    await input('type', null, { text: '/引用' });
    await wait('!!document.querySelector("[data-linnya-probe-menu-option=citation]")', '引用菜单项');
    await click('[data-linnya-probe-menu-option=citation]');
    await click('.citation-tab:last-child');
    await input('type', '.citation-web-manual-tab .form-group:first-child input', { text: 'http://127.0.0.1:1/tides' });
    await input('type', '.citation-web-manual-tab .form-group:nth-child(2) input', { text: '合成海岸年鉴' });
    await click('.citation-web-manual-tab .action-section button:last-child');
    await wait('!!document.querySelector(".citation-mark")', '年鉴来源');
    await openWorkspaceObject(cdp, session, 'assistant');
    await openWorkspaceObject(cdp, session, project);
    const start = async () => {
      await click('.app-header-right [aria-label=新对话]');
      await wait(`!!document.querySelector('${composer}')`, '新对话');
      await click(modelTrigger);
      await click('.input-footer-model-options [role=option]');
    };
    const send = async (text, completion) => {
      await input('type', composer, { text });
      await click('.ai-assistant-input .send-button');
      await wait(`document.querySelector('.conversation-chat-surface')?.innerText.includes(${JSON.stringify(completion)}) && !!document.querySelector('.send-button:not(.is-running)')`, completion, 45000);
      return evaluate(cdp, `(async () => (await import('/apps/renderer/domains/conversation/store/assistantStore.ts')).useAssistantStore().activeConversationId)()`);
    };
    await start();
    const fold = await send('核对目录中的观测记录。', '目录核对完毕');
    await start();
    await input('type', composer, { text: '@潮位手册' });
    await wait('!!document.querySelector("[role=option]")', '手册候选');
    await input('press', null, { key: 'Enter' });
    await wait('!!document.querySelector(".ai-assistant-quote-preview__pill")', '引用卡片');
    const report = await send('计算均值，附来源。', '读数来源');
    await start();
    const missing = await send('查看旧记录。', '没有找到旧记录');
    await start();
    await click(composer);
    await evaluate(cdp, `(${pasteSampleImage})()`);
    await wait('!!document.querySelector(".conversation-image-draft-item.is-ready")', '附件上传');
    const photo = await send('分区图是什么颜色？', '已收到三色分区图');
    await start();
    for (const day of days) await send(day, `${day}已完成`);
    server.assertComplete();
    const timeline = await evaluate(cdp, `(async () => (await import('/apps/renderer/domains/conversation/store/assistantStore.ts')).useAssistantStore().activeConversationId)()`);
    return { document, fold, report, missing, photo, timeline, turns: days.length, requests: server.observations().length };
  } finally {
    db.close();
    await server.close();
  }
}

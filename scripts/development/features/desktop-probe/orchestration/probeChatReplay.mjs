import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { mediaConversation, mediaOrigin } from '../runtime/chatMediaHistory.mjs';
import { failChatRequest, samplePath } from './probeChatFixtures.mjs';

const conversation = 'probe-coast-trace';

export async function prepareChatReplay(clone, projectId) {
  // 事件存储有独立的日志和数据库生命周期，不把它的 stdout 混入探针的单行 JSON 回执。
  const script = fileURLToPath(new URL('../runtime/seedChatReplay.mjs', import.meta.url));
  await promisify(execFile)(process.execPath, [script, clone.root, clone.workspaceDb, projectId, conversation, samplePath(clone.root)], { timeout: 30000 });
}

export async function exerciseChatReplay({ run, check }) {
  const click = (label, selector) => run.action(label, 'click', { selector });
  run.setSurface('合成历史与子任务详情');
  const trace = `${conversation}/subrun-trace`;
  await failChatRequest(run, trace);
  await run.openDocument(conversation, '打开两岸调查回放');
  await run.match('!!document.querySelector(".turn-work-fold,.deep-trace__action")', '历史过程就绪');
  if (await run.evaluate('!!document.querySelector(".turn-work-fold")')) await click('展开调查记录', '.turn-work-fold');
  await check('子任务详情往返', async () => {
    for (const [label, selector] of [['底栏返回', '.subrun-detail-footer button'], ['标题栏返回', '.breadcrumb-segment--parent-action']]) {
      await click('展开子任务记录', '.tool-registry-card:has(.subrun-progress-card) .tool-card__header');
      if (label === '底栏返回') {
        await check('历史步骤请求失败后重试', async () => {
          await run.match(`!!document.querySelector('.deep-trace__retry')`, '等待重载步骤');
          await click('重试读取步骤', '.deep-trace__retry');
          await run.match(`!document.querySelector('.deep-trace__retry')`, '重读成功');
        });
        await failChatRequest(run, trace);
      }
      await click('打开子任务详情', '.deep-trace__action');
      if (label === '底栏返回') {
        await check('详情请求失败后重试', async () => {
          await run.match(`!!document.querySelector('.subrun-detail__state button')`, '等待重载详情');
          await click('重新获取详情', '.subrun-detail__state button');
        });
      }
      await run.match(`document.querySelector('.subrun-detail')?.innerText.includes('两处测站均有读数')`, '只读子任务结果');
      await run.checkpoint('历史子任务回答');
      await click(label, selector);
      const restored = await run.evaluate('!!document.querySelector(".deep-trace__action") && !!document.querySelector(".ai-assistant-input")');
      run.check('round-trip', `查看子任务后${label}`, restored, { restored });
    }
  });
  await check('未安装工具的历史诊断', async () => {
    const receipt = '.tool-calls-message.tool-card:not(.tool-error-wrapper):not(.tool-registry-card) .tool-card__header';
    await click('收起历史插件回执', receipt);
    await click('展开历史插件回执', receipt);
    await click('收起工具错误', '.tool-error-wrapper .tool-card__header');
    await click('查看工具错误', '.tool-error-wrapper .tool-card__header');
  });
  await check('工具错误引导至模型设置', async () => {
    await click('查看图片模型配置', '.tool-error-card__actions button');
    await run.action('退出设置', 'press', undefined, { key: 'Escape' });
  });
}

export async function interceptChatMedia({ cdp, session }) {
  const body = readFileSync(samplePath(session.root)).toString('base64');
  const off = cdp.onEvent(({ method, params }) => {
    if (method === 'Fetch.requestPaused') return cdp.send('Fetch.fulfillRequest', {
      requestId: params.requestId, responseCode: 200, body,
      responseHeaders: [{ name: 'Content-Type', value: 'image/png' }, { name: 'Access-Control-Allow-Origin', value: '*' }],
    });
  });
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: `${mediaOrigin}*.png` }] });
  // 最近历史菜单还会回到图片会话，必须等整个分叉完成后才能停止拦截。
  return async () => {
    await cdp.send('Fetch.disable');
    off();
  };
}

export async function exerciseChatMedia({ run, check }) {
  run.setSurface('年鉴与图片回放');
  const click = (label, selector) => run.action(label, 'click', { selector });
  const escape = () => run.action('关闭图片', 'press', undefined, { key: 'Escape' });
  await run.openDocument(mediaConversation, '打开合成年鉴');
  if (await run.evaluate('!!document.querySelector(".turn-work-fold")')) await click('展开年鉴过程', '.turn-work-fold');
  await run.action('上滚到年鉴开头', 'scroll', { selector: '.conversation-host-viewport' }, { dx: 0, dy: -3000 });
  for (const [label, selector] of [['检索结果', '.web-search-card'], ['网页正文', '.web-read-card']]) {
    await check(label, async () => {
      const header = `.tool-registry-card:has(${selector}) .tool-card__header`;
      await click(`展开${label}`, header);
      await click(`打开${label}来源（已拦截）`, `${selector} a`);
      if (selector === '.web-search-card') {
        await check('检索步骤折叠', async () => {
          const trace = '.web-search-card .deep-trace__header';
          await click('展开历史检索步骤', trace);
          await click('收起历史检索步骤', trace);
        });
      }
      await click(`收起${label}`, header);
    });
  }
  await check('图片搜索预览', async () => {
    await click('预览检索图片', '.image-search-strip__item');
    await escape();
  });
  await click('查看图片原始来源（已拦截）', '.web-read-image__host');
  for (const [label, kind] of [['单图', 'single-item'], ['组图', 'grid-item']]) {
    await check(`历史${label}`, async () => {
      const image = `.image-renderer .${kind}`;
      const control = index => `${image} .image-controls button:nth-child(${index})`;
      const hover = () => run.action(`悬停${label}`, 'hover', { selector: image });
      await run.reveal({ selector: image }, label);
      await hover();
      await run.match(`document.querySelector('${image} img')?.naturalWidth === 480`, '图片已解码');
      await click(`复制${label}`, control(1));
      await click(`打开${label}`, control(2));
      await escape();
      await hover();
      await click(`下载${label}（已拦截）`, control(3));
    });
  }
}

import { failChatRequest, samplePath } from './probeChatFixtures.mjs';
import { waitFor } from '../infrastructure/cdpClient.mjs';
import { composer } from './probeChatSeed.mjs';
import { option } from './probeChatHistory.mjs';
import { pasteSampleImage } from './probeSampleImage.mjs';

async function withImageChooser(cdp, root, execute) {
  const file = samplePath(root);
  let selection;
  const off = cdp.onEvent(({ method, params }) => {
    if (method !== 'Page.fileChooserOpened') return;
    selection = cdp.send('DOM.setFileInputFiles', { files: [file], backendNodeId: params.backendNodeId });
  });
  await cdp.send('Page.enable');
  await cdp.send('Page.setInterceptFileChooserDialog', { enabled: true });
  try {
    await execute();
    await waitFor(() => selection, '合成文件选择', 3000);
  } finally {
    off();
    await cdp.send('Page.setInterceptFileChooserDialog', { enabled: false });
  }
}

export async function exerciseChatAttachments({ cdp, run, seed, check, session }) {
  const click = (label, selector) => run.action(label, 'click', { selector });
  const press = key => run.action(key, 'press', undefined, { key });
  const ready = selector => run.match(`!!document.querySelector(${JSON.stringify(selector)})`, selector);
  const choose = (label, selector) => withImageChooser(cdp, session.root, () => click(label, selector));
  const gallery = '.conversation-image-gallery__preview';
  const draft = '.conversation-image-draft-item';
  const edit = '.conversation-image-edit__item';
  const decoded = async selector => {
    const size = await run.match(`(() => {
      const image = document.querySelector('${selector} img');
      return image?.naturalWidth && [image.naturalWidth, image.naturalHeight];
    })()`, '解码分区图');
    run.check('business-assertion', `合成图片尺寸 · ${selector}`, size[0] === 480 && size[1] === 216, { size });
  };
  const test = (title, execute) => check(title, async () => {
    run.setSurface(title);
    await execute();
  });
  await test('草稿附件、失败与重试', async () => {
    await run.openDocument(seed.chat.fold, '打开核对目录');
    await click('添加菜单', '.input-action-menu-button');
    await choose('选择图片文件', option('attachment:image'));
    await ready(`${draft}.is-ready`);
    await click('预览待发送图片', `${draft}__preview`);
    await press('Escape');
    await click('移除待发送图片', `${draft}__remove`);
    await failChatRequest(run, 'attachments/images');
    await run.action('聚焦输入区', 'click', { selector: composer }, { retains: true });
    await run.pasteImage(pasteSampleImage);
    await ready(`${draft}.is-failed`);
    const retried = await click('重新上传附件', `${draft}__retry`);
    await ready(`${draft}.is-ready`);
    await decoded(draft);
    run.verify(retried, true);
    await click('清空附件', `${draft}__remove`);
    await run.dropImage(composer, samplePath(session.root));
    await ready(`${draft}.is-ready`);
    await decoded(draft);
    await click('移除拖入的图片', `${draft}__remove`);
  });
  await test('历史图片预览恢复', async () => {
    await failChatRequest(run, 'assets/images/');
    await run.openDocument(seed.chat.photo, '打开带图的会话');
    const retry = '.conversation-image-gallery .is-retryable';
    await ready(retry);
    await click('重载失败的预览', retry);
    await decoded(gallery);
    await click('打开历史图片', gallery);
    await press('Escape');
  });
  const actions = '.user-message-action-buttons';
  const hover = () => run.action('悬停用户消息', 'hover', { selector: '.user-message-container .message-content' });
  const start = async () => {
    await hover();
    await click('编辑有附件的消息', `${actions} button:first-child`);
    await ready('.edit-textarea');
  };
  await test('编辑图片、重排和取消', async () => {
    await run.openDocument(seed.chat.photo, '回到分区图');
    await hover();
    await click('复制用户问题', '.user-message-copy-button');
    await start();
    await click('预览编辑中的图片', '.conversation-image-edit__preview');
    await press('Escape');
    await failChatRequest(run, 'attachments/images');
    await choose('编辑时追加合成图片', '.conversation-image-edit__footer button');
    await ready(`${edit}:nth-child(2) .conversation-image-edit__actions button:nth-child(4)`);
    await click('重试编辑中的上传', `${edit}:nth-child(2) .conversation-image-edit__actions button:first-child`);
    await ready(`${edit}:nth-child(2) .conversation-image-edit__actions button:first-child:not(:disabled)`);
    const order = () => run.evaluate(`Array.from(document.querySelectorAll('.conversation-image-edit__preview img'), node => node.alt)`);
    const initial = await order();
    await click('第二张向左移', `${edit}:nth-child(2) .conversation-image-edit__actions button:first-child`);
    const moved = await order();
    await click('首张向右移', `${edit}:first-child .conversation-image-edit__actions button:nth-child(2)`);
    const restored = await order();
    run.check('round-trip', '两张图左右移动后次序复原', new Set(initial).size === 2 && moved.join() === initial.toReversed().join() &&
      initial.join() === restored.join(), { initial, moved, restored });
    await click('移除追加图片', `${edit}:nth-child(2) .conversation-image-edit__actions button:last-child`);
    await run.fill('编辑问题', { selector: '.edit-textarea' }, '待取消的提问');
    await click('取消修改', '.edit-button.cancel');
    const state = await run.evaluate(`({ images: document.querySelectorAll('${gallery}').length,
      content: document.querySelector('.user-message-container .message-content')?.innerText })`);
    run.check('round-trip', '取消后只保留原图和原文', state.images === 1 && state.content === '分区图是什么颜色？', state);
  });
  await test('编辑后重发与重新生成', async () => {
    await start();
    await run.fill('改写问题', { selector: '.edit-textarea' }, '请再次复核分区图。');
    await click('提交修改并重发', '.edit-button.save');
    await run.match(`document.body.innerText.includes('复核成功')`, '修改后的回答');
    await hover();
    await click('重新生成', `${actions} button:nth-child(2)`);
    await run.match(`document.body.innerText.includes('二次复核成功')`, '重新生成的回答');
    await run.checkpoint('保留原图并重新生成');
    await click('跳转至手册引用段落', '.ai-ref-link');
  });
}

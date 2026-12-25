import { composer, modelTrigger } from './probeChatSeed.mjs';
import { menuOptionMarker } from '../functions/vueSourceEntries.mjs';

export const option = value => `[${menuOptionMarker}=${JSON.stringify(value)}]`;
const history = '.app-header-right [aria-label=历史对话]';
const newChat = '.app-header-right [aria-label=新对话]';
const permission = '.input-footer-command-permission-trigger';
const viewport = '.conversation-host-viewport';
const paneButton = '.workspace-right-toggle button';
const swap = '.workspace-layout-actions button';
const content = selector => `document.querySelector(${JSON.stringify(selector)})?.innerText.trim()`;

export async function exerciseChatHistory({ run, seed, check }) {
  const click = (label, selector, options) => run.action(label, 'click', { selector }, options);
  const hover = (label, selector) => run.action(label, 'hover', { selector });
  const press = key => run.action(key, 'press', undefined, { key });
  const ready = selector => run.match(`!!document.querySelector(${JSON.stringify(selector)})`, selector);
  const active = selector => run.evaluate(`!!document.querySelector(${JSON.stringify(selector)})?.checkVisibility({opacityProperty:true})`);
  const text = selector => run.evaluate(content(selector));
  const input = value => run.action(`输入 ${value}`, 'type', undefined, { text: value });
  const open = async (id, title) => {
    await run.openDocument(seed.chat[id], title);
    await ready('.conversation-visual-row');
  };
  const test = (title, execute) => check(title, async () => {
    run.setSurface(title);
    await execute();
  });
  await test('时间轴和长回复', async () => {
    await open('timeline', '打开十轮复核');
    await click('展开时间轴', '.app-header-right [aria-label=展开时间轴]');
    const dots = await run.evaluate('document.querySelectorAll(".timeline-dot").length');
    run.check('business-assertion', '每轮一枚时间轴标记', dots === seed.chat.turns, { dots, turns: seed.chat.turns });
    for (const n of [1, 6]) {
      const dot = `.timeline-dot:nth-child(${n})`;
      await hover(`悬停第 ${n} 轮`, dot);
      await click(`定位第 ${n} 轮`, dot);
      await run.match(`document.querySelector('${viewport}').innerText.includes('第 ${n} 次复核')`, '目标轮次渲染');
      await run.checkpoint(`第 ${n} 轮及相邻回复`);
    }
    for (const dy of [610, 1850, -560]) await run.action(`滚动回复 ${dy} px`, 'scroll', { selector: viewport }, { dx: 0, dy });
    const bottom = await click('回到底部', '.panel-footer .scroll-to-bottom-btn');
    await run.match(`!document.querySelector('.scroll-to-bottom-btn')`, '回到底部按钮收起');
    const distance = await run.evaluate(`((v) => v.scrollHeight - v.scrollTop - v.clientHeight)(document.querySelector('${viewport}'))`);
    run.check('round-trip', '长回复浏览后回到底部', distance <= 1, { distance });
    run.verify(bottom, distance <= 1);
    const timeline = { selector: '.app-header-right [aria-label=展开时间轴]' };
    await click('收起时间轴', '.app-header-right [aria-label=收起时间轴]');
    for (const delay of [0, 60, 150]) {
      const elapsed = await run.interruptClicks(`连续切换时间轴 ${delay} ms`, timeline, timeline, delay);
      const collapsed = await active(timeline.selector);
      const marker = await active('.timeline-dot');
      run.check('interrupt', `时间轴切换 ${delay} ms 后复位`, collapsed && !marker, { elapsed, collapsed, marker });
    }
  });
  await test('草稿换行和撤销', async () => {
    await click('侧栏新对话', '.sidebar-fixed-top .sidebar-entry:first-child');
    await run.action('填写草稿', 'type', { selector: composer }, { text: '潮位草稿' });
    const before = await text(composer);
    await press('Shift+Enter');
    await input('复核');
    const multiline = await text(composer);
    run.check('form', '换行保留两行草稿', /^潮位草稿\n+复核$/u.test(multiline), { multiline });
    await press('Meta+z');
    const undone = await text(composer);
    run.check('undo', '撤销新增的第二行文字', undone === before, { before, undone });
    await press('Meta+Shift+z');
    const redone = await text(composer);
    run.check('undo', '重做恢复完整多行草稿', redone === multiline, { redone, multiline });
    await press('Meta+a');
    await press('Backspace');
  });
  await test('文档引用和预览', async () => {
    await open('photo', '打开有附件的历史对话');
    const pill = '.ai-assistant-quote-preview__pill-action';
    const mention = async () => {
      await run.action('输入 @潮位', 'type', { selector: composer }, { text: '@潮位' });
      await ready('[role=option]');
      await press('Enter');
      await ready(pill);
    };
    await mention();
    await hover('悬停引用标签', pill);
    await ready('.conversation-reference-hover');
    await hover('进入引用预览', '.conversation-reference-hover');
    await run.checkpoint('引用来源正文');
    await hover('回到引用标签', pill);
    const hits = await run.evaluate(`Array.from(document.querySelectorAll('.ai-assistant-quote-preview__pill button'), button => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return { label: button.getAttribute('aria-label') || button.innerText, x, y, width, height,
        hit: button.contains(document.elementFromPoint(x + width / 2, y + height / 2)) };
    })`);
    run.check('geometry', '引用与移除按钮的中心独立可点', hits.length === 2 && hits.every(item => item.hit), { hits });
    await click('移除单个引用', '.ai-assistant-quote-preview__pill-close');
    await mention();
    await click('清除引用', '.ai-assistant-quote-preview__clear-button');
    await mention();
    await click('打开引用文档', pill);
    await click('清理引用草稿', '.ai-assistant-quote-preview__clear-button');
  });
  await test('双栏对话往返', async () => {
    await run.openDocument(seed.chat.document, '打开潮位手册');
    const pane = '.conversation-side-pane .conversation-chat-surface';
    const geometry = () => run.evaluate(`(() => {
      const rect = document.querySelector('.conversation-chat-surface')?.getBoundingClientRect();
      return rect && { left: rect.left, right: rect.right, width: rect.width, inView: rect.left >= 0 && rect.right <= innerWidth };
    })()`);
    if (!await active(pane) || !(await geometry()).inView) await click('展开右栏对话', paneButton);
    await ready(pane);
    const before = await geometry();
    await click('右栏新对话', newChat);
    await click('右栏历史', history);
    await click('选中最近对话', '.history-dropdown-wrapper [role=option]');
    await click('对调左右面板', swap);
    const swapped = await geometry();
    await click('恢复右栏对话', swap);
    const after = await geometry();
    run.check('round-trip', '对调两次恢复列宽和位置', before.inView && after.inView && swapped.inView && swapped.left < before.left && Math.abs(before.left - after.left) <= 1, { before, swapped, after });
    await click('合上对话', paneButton);
    await click('重新展开对话', paneButton);
    await run.checkpoint('右侧对话已恢复');
  });
  await test('命令权限与上下文用量', async () => {
    await open('report', '打开附来源的计算结果');
    await click('上下文用量环', '.context-window-usage-trigger');
    await press('Escape');
    for (const level of ['read_only', 'standard', 'follow']) {
      await click('命令权限', permission);
      await click(`权限 ${level}`, option(level));
    }
    await click('打开模型选择', modelTrigger);
    await press('Escape');
  });
  await test('来源、公式与代码', async () => {
    await open('report', '打开报告与来源');
    await hover('悬停来源标记', '.conversation-citation-node');
    await ready('.citation-popover');
    await hover('移入来源卡片', '.citation-popover');
    await click('查看网页来源（外部打开已拦截）', '.citation-popover .web-open-link');
    await hover('离开来源浮层', '.context-window-usage-trigger');
    // 来源卡片离开后仍会短暂接收指针，等它退场再检查下面的公式与代码。
    await run.match(`!document.querySelector('.citation-popover')`, '来源浮层已退场');
    await hover('悬停公式', '.md-math-block-node');
    await click('复制公式', '.md-math-copy-button');
    await hover('悬停代码', '.smart-code-block');
    await click('复制代码', '.smart-code-block .copy-button');
    await click('打开回答里的手册链接', '.conversation-resource-link');
  });
  await test('工具步骤与思考', async () => {
    await open('report', '进入含思考的回答');
    await click('展开读取步骤', '.turn-work-fold');
    await click('展开思考', '.thought-header');
    const thought = await text('.thought-content');
    run.check('business-assertion', '思考来自同轮请求', thought?.includes('两站'), { thought });
    await click('收起思考', '.thought-header');
    await click('打开所读文档', '.tool-card__title-link');
  });
  await test('失败的工具调用', async () => {
    await open('missing', '打开缺少来源的对话');
    await click('展开失败步骤', '.turn-work-fold');
    await run.checkpoint('读取失败提示');
  });
  await test('历史列表与改名', async () => {
    await open('timeline', '回到十轮复核');
    if (!await active('.chat-list-toggle-row')) await click('展开项目对话列表', '.sidebar-project-group:first-child .project-row');
    await click('展开较早对话', '.chat-list-toggle-row');
    await click('折叠较早对话', '.chat-list-toggle-row');
    await click('历史对话菜单', history);
    await click('显示全部历史', option('view-all'));
    await ready('.chat-list-item');
    const row = '.sidebar-chat-list:not(.sidebar-chat-list--outer-list) .chat-list-item:first-child';
    await run.match(`document.querySelector('${row}')?.getBoundingClientRect().width > 0`, '列表已展开');
    const menu = async () => {
      await hover('悬停首条历史', row);
      await click('会话更多', `${row} .chat-list-action-button`);
    };
    await menu();
    await click('置顶对话', option('pin'));
    await menu();
    await click('取消置顶对话', option('pin'));
    const before = await text(`${row} .chat-list-title`);
    await menu();
    await click('进入改名', option('rename'));
    const field = '.chat-list-item input';
    await run.fill('输入暂定标题', { selector: field }, '合成草案');
    await press('Escape');
    const restored = await text(`${row} .chat-list-title`);
    run.check('round-trip', '改名 Esc 保留原标题', restored === before && !!before, { before, restored });
    await menu();
    await click('重新改名', option('rename'));
    await run.fill('保存合成标题', { selector: field }, '两岸月度对照');
    await press('Enter');
    const renamed = await text(`${row} .chat-list-title`);
    run.check('form', '提交改名后标题更新', renamed === '两岸月度对照', { renamed });
    await click('切向下一条历史', '.sidebar-chat-list:not(.sidebar-chat-list--outer-list) .chat-list-item:nth-child(2)');
    await click('打开改名的会话', row);
    await run.action('打开选择菜单', 'click', { selector: row }, { button: 'right' });
    await press('Escape');
  });
  await test('项目对话搜索', async () => {
    if (!await active('.project-nav-tabs')) {
      await hover('悬停合成项目', '.sidebar-project-group:first-child .project-row');
      await click('打开项目侧栏', '.sidebar-project-group:first-child .project-row-actions button:first-child');
    }
    await click('项目侧栏对话页', '.project-nav-tabs [data-option-value="chat"]', { retains: true });
    const search = '.project-nav-search-input';
    await run.fill('无结果查询', { selector: search }, '没有这个标题');
    await run.fill('按标题查找', { selector: search }, '核对');
    await run.fill('清空历史检索', { selector: search }, '');
    await click('从项目侧栏新建对话', '.project-nav-create-button');
  });
}

import { exploreSurfaces } from './probeFrontier.mjs';
import { option } from './probeChatHistory.mjs';
import { modelTrigger } from './probeChatSeed.mjs';

// 只有不发请求的选项可由队列自由重放。发送、审批、文件框和恢复运行需要各自的回环脚本与前置状态。
export async function exploreChatFrontier(options) {
  const { run, seed, check } = options;
  const click = (label, selector) => run.action(label, 'click', { selector });
  const open = async () => {
    if (await run.evaluate(`!!document.querySelector('.settings-modal-overlay,[role=dialog],[role=alertdialog]')`)) {
      await run.action('退出设置或管理弹窗', 'press', undefined, { key: 'Escape' });
    }
    await run.openDocument(seed.chat.report, '恢复带来源的会话');
    await run.match(`!!document.querySelector('.conversation-answer-actions')`, '回答动作就绪');
  };
  const surfaces = [
    { label: '回答操作', region: '.conversation-answer-actions button', async enter() {
      await open();
      await run.action('悬停回答', 'hover', { selector: '.conversation-visual-row:has(.conversation-answer-actions)' });
    } },
    { label: '输入卡片的工具选择', region: `.input-action-menu-button,${option('agent:deep_research')},.agent-choice-trigger,.agent-choice-trigger:hover .agent-choice-trigger-close`, enter: open },
    { label: '模型管理入口', region: `${modelTrigger},${option('__manage_conversation_models__')}`, enter: open },
    { label: '命令权限设置入口', region: `.input-footer-command-permission-trigger,${option('open-settings')}`, enter: open },
    { label: '项目新对话建议', region: '.project-chat-suggestion-chip', async enter() {
      await open();
      // 右侧栏只提供底部输入，项目建议只装配在主栏首页。先把对话换到主栏。
      if (await run.evaluate(`!!document.querySelector('.conversation-side-pane .conversation-chat-surface')`)) {
        await click('切到主栏对话', '.workspace-layout-actions button');
      }
      await click('从项目开始对话', '.app-header-right [aria-label=新对话]');
      await run.match(`!!document.querySelector('.project-chat-suggestion-chip')`, '项目首页建议');
    } },
    { label: '最近会话切换', region: '.app-header-right [aria-label=历史对话],.history-dropdown-wrapper [role=option]', enter: open },
    { label: '移除分叉内的历史会话', region: `.sidebar-chat-menu-wrapper ${option('delete')},[role=alertdialog] button,[role=dialog] button`, async enter() {
      await open();
      await click('展开历史菜单', '.app-header-right [aria-label=历史对话]');
      await click('进入历史列表', option('view-all'));
      const row = '.sidebar-chat-list:not(.sidebar-chat-list--outer-list) .chat-list-item:first-child';
      await run.match(`document.querySelector('${row}')?.getBoundingClientRect().width > 0`, '项目历史就绪');
      await run.action('悬停待移除的对话', 'hover', { selector: row });
      await click('打开会话菜单', `${row} .chat-list-action-button`);
    } },
  ];
  await exploreSurfaces(run, options, check, surfaces);
}

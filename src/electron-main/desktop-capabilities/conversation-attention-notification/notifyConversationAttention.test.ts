import { beforeEach, expect, it, vi } from 'vitest';
import type { ConversationAttentionNotification } from '@app/schemas/conversation-attention';
import { clearRendererReadyEventForTesting, publishRendererReady } from '../../events/rendererReadyEvent';
import { createConversationAttentionDesktopNotifications } from './notifyConversationAttention';

const desktop = vi.hoisted(() => ({
  locale: 'zh-CN',
  mainWindow: null as null | { isFocused: () => boolean; webContents: object },
  notices: [] as Array<{ options: unknown; handlers: Map<string, (details?: { reason?: string }) => void> }>,
  reveal: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { getLocale: () => desktop.locale },
  Notification: class {
    static isSupported() { return true; }
    handlers = new Map<string, (details?: { reason?: string }) => void>();
    constructor(options: unknown) { desktop.notices.push({ options, handlers: this.handlers }); }
    once(event: string, handler: () => void) { this.handlers.set(event, handler); }
    on(event: string, handler: (details?: { reason?: string }) => void) { this.handlers.set(event, handler); }
    show() {}
  },
}));
vi.mock('../../window-manager', () => ({ getMainWindow: () => desktop.mainWindow, revealMainWindow: desktop.reveal }));

beforeEach(() => {
  clearRendererReadyEventForTesting();
  desktop.locale = 'zh-CN';
  desktop.mainWindow = null;
  desktop.notices.length = 0;
  vi.clearAllMocks();
});

const notice = (overrides: Partial<ConversationAttentionNotification> = {}): ConversationAttentionNotification => ({
  kind: 'awaiting_approval',
  counts: { approval: 1, answer: 0, decision: 0 },
  conversation_id: 'conversation-1',
  project_id: 'project-1',
  project_name: '交稿',
  conversation_title: '发布方案',
  decision_card_id: null,
  decision_title: null,
  source: { kind: 'user' },
  ...overrides,
});

it('窗口不在前台时按四种来源、决策卡与合并事项生成一句话系统通知；点通知带卡号交给界面打开', () => {
  const notifications = createConversationAttentionDesktopNotifications();
  try {
    const userApproval = notice();
    const externalAnswer = notice({
      kind: 'awaiting_answer',
      counts: { approval: 0, answer: 1, decision: 0 },
      conversation_title: null,
      source: { kind: 'external', sender: { entry: 'linnya_cli' } },
    });
    const delegatedDecision = notice({
      kind: 'pending_decision',
      counts: { approval: 0, answer: 0, decision: 1 },
      decision_card_id: 'card-42',
      decision_title: '选择部署方案',
      source: { kind: 'delegated' },
    });
    const scheduledMerged = notice({
      kind: 'awaiting_approval',
      counts: { approval: 2, answer: 1, decision: 1 },
      decision_card_id: 'card-99',
      decision_title: '确认输出路径',
      source: { kind: 'scheduled' },
    });

    notifications.notify(userApproval);
    notifications.notify(externalAnswer);
    notifications.notify(delegatedDecision);
    notifications.notify(scheduledMerged);

    desktop.locale = 'en-US';
    notifications.notify(notice({
      project_name: 'Release',
      source: { kind: 'external', sender: { entry: 'linnya_cli', name: 'Codex' } },
    }));
    notifications.notify(notice({
      kind: 'pending_decision',
      counts: { approval: 0, answer: 0, decision: 1 },
      project_id: null,
      project_name: null,
      decision_card_id: 'card-7',
      decision_title: 'Pick layout',
      source: { kind: 'user' },
    }));

    expect(desktop.notices.map(item => item.options)).toEqual([
      { title: '发布方案', body: '项目“交稿”等待你批准命令。' },
      { title: '未命名对话', body: '项目“交稿”等待你回答提问（Linnya CLI 发起）。' },
      { title: '发布方案', body: '项目“交稿”等待你处理决策“选择部署方案”（派出的对话）。' },
      { title: '发布方案', body: '项目“交稿”等待你批准 2 条命令、回答提问、处理决策（定时任务）。' },
      { title: '发布方案', body: 'Project "Release" is awaiting your command approval (started by Codex).' },
      { title: '发布方案', body: 'Linnya Assistant is awaiting your decision on "Pick layout".' },
    ]);

    // 点击决策卡系统通知：拉起窗口并在 Renderer 就绪后携带 decision_card_id 转发打开意图。
    desktop.notices[2]?.handlers.get('click')?.();
    expect(desktop.reveal).toHaveBeenCalledOnce();
    const contents = { send: vi.fn(), isDestroyed: () => false, isLoadingMainFrame: () => false };
    desktop.mainWindow = { isFocused: () => true, webContents: contents };
    publishRendererReady(contents);
    expect(contents.send).toHaveBeenLastCalledWith('conversation-attention:notify', delegatedDecision, true);

    // 窗口在前台（但用户在看别处）：不弹系统通知，交给界面显示可点击的应用内提示。
    notifications.notify(delegatedDecision);
    expect(contents.send).toHaveBeenLastCalledWith('conversation-attention:notify', delegatedDecision);
    expect(desktop.notices).toHaveLength(6);
  } finally {
    notifications.dispose();
  }
});

it('一并确认仅在后台发系统通知，点击只拉起窗口，不向对话投递虚构的导航请求', () => {
  const notifications = createConversationAttentionDesktopNotifications();
  const send = vi.fn();
  desktop.mainWindow = { isFocused: () => true, webContents: { send } };
  notifications.notify({ kind: 'workbench_batch', count: 3 });
  expect(desktop.notices).toHaveLength(0);
  desktop.mainWindow.isFocused = () => false;
  notifications.notify({ kind: 'workbench_batch', count: 3 });
  expect(desktop.notices).toHaveLength(1);
  desktop.notices[0].handlers.get('click')?.();
  expect(desktop.reveal).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
  notifications.dispose();
});

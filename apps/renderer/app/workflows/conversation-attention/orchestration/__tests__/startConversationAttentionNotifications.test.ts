// @vitest-environment jsdom

import { nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ConversationAttentionNotification,
  ConversationAttentionVisibilityReport,
} from '@app/schemas/conversation-attention';
import { initializeLocalization } from '@app/localization';
import { useBackendHealthStore } from '@/app/backend-health';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import { ensureConversationLocalizationRegistered } from '@/domains/conversation/registrations/ensureConversationLocalizationRegistered';
import { useConversationState } from '@/domains/conversation/store/conversationState';
import { useWorkbenchViewStore } from '@/domains/workbench';
import {
  registerWorkspaceNavigationPort,
  type WorkspaceConversationNavigationRequest,
  type WorkspaceNavigationPort,
} from '@/shared/ports/workspaceNavigationPort';
import { useUIStore } from '@/shared/stores/ui';
import {
  startConversationAttentionNotifications,
  type InAppConversationAttentionNotice,
} from '../startConversationAttentionNotifications';

let notifyListener: ((notification: ConversationAttentionNotification, open: boolean) => void) | null = null;
let focusListener: ((focused: boolean) => void) | null = null;
let reportedVisibilities: ConversationAttentionVisibilityReport[] = [];
let openedConversations: WorkspaceConversationNavigationRequest[] = [];
let shownToasts: InAppConversationAttentionNotice[] = [];
let disposeAttention: (() => void) | undefined;

const sampleNotice = (
  overrides: Partial<ConversationAttentionNotification> = {},
): ConversationAttentionNotification => ({
  kind: 'awaiting_approval',
  counts: { approval: 1, answer: 0, decision: 0 },
  conversation_id: 'conv-1',
  project_id: 'project-1',
  project_name: '交稿',
  conversation_title: '发布方案',
  decision_card_id: null,
  decision_title: null,
  source: { kind: 'user' },
  ...overrides,
});

function createStubNavigationPort(): WorkspaceNavigationPort {
  return {
    openWorkspace: vi.fn(async () => true),
    openEmptyProjectFiles: vi.fn(async () => true),
    openKnowledgeBase: vi.fn(async () => true),
    openPluginStore: vi.fn(async () => true),
    openProjectOverview: vi.fn(async () => true),
    openScheduledTasks: vi.fn(async () => true),
    openWorkbench: vi.fn(async () => true),
    openCustomAgents: vi.fn(async () => true),
    returnToWorkspace: vi.fn(async () => true),
    openDocumentTarget: vi.fn(async () => true),
    openDocumentByNodeType: vi.fn(async () => true),
    openConversation: vi.fn(async request => {
      openedConversations.push(request);
      return true;
    }),
    openDraftConversation: vi.fn(async () => true),
    openDocument: vi.fn(async () => true),
    toggleWorkspacePanePlacement: vi.fn(),
    toggleWorkspaceRightPaneVisibility: vi.fn(),
    closeWorkspaceDocument: vi.fn(async () => undefined),
  };
}

beforeEach(() => {
  setActivePinia(createPinia());
  ensureConversationLocalizationRegistered();
  initializeLocalization({ document });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);

  notifyListener = null;
  focusListener = null;
  reportedVisibilities = [];
  openedConversations = [];
  shownToasts = [];

  registerWorkspaceNavigationPort(createStubNavigationPort());
  Object.defineProperty(window, 'innerWidth', { value: 1400, configurable: true });
  Object.defineProperty(window, 'electronAPI', {
    value: {
      onWindowFocusState: (listener: (focused: boolean) => void) => {
        focusListener = listener;
        return () => { focusListener = null; };
      },
      conversationAttention: {
        onNotify: (listener: (notification: ConversationAttentionNotification, open: boolean) => void) => {
          notifyListener = listener;
          return () => { notifyListener = null; };
        },
        getSettings: vi.fn(async () => ({ enabled: true })),
        setSettings: vi.fn(async (request: { enabled: boolean }) => request),
        reportVisibility: vi.fn(async (report: ConversationAttentionVisibilityReport) => {
          reportedVisibilities.push(report);
          return null;
        }),
      },
    },
    configurable: true,
    writable: true,
  });

  disposeAttention = startConversationAttentionNotifications(notice => {
    shownToasts.push(notice);
  });
});

afterEach(() => {
  disposeAttention?.();
  disposeAttention = undefined;
  vi.restoreAllMocks();
});

describe('startConversationAttentionNotifications', () => {
  it('如实上报当前实际可见对话与窗口焦点：覆盖整页切换、对话栏收起、设置弹窗、窗口失焦与后台重连', async () => {
    const conversationState = useConversationState();
    const layoutStore = useLayoutStore();
    const uiStore = useUIStore();
    const backendHealth = useBackendHealthStore();

    expect(reportedVisibilities).toEqual([{ window_focused: true, visible_conversation_id: null }]);

    conversationState.setActiveConversation('conv-1');
    await nextTick();
    expect(reportedVisibilities[reportedVisibilities.length - 1]).toEqual({ window_focused: true, visible_conversation_id: 'conv-1' });

    // 切到整页（如项目概览）：activeConversationId 没变，但用户此刻看不到那段对话。
    layoutStore.openBypassView({ type: 'project-overview', projectId: 'project-1' });
    await nextTick();
    expect(reportedVisibilities[reportedVisibilities.length - 1]).toEqual({ window_focused: true, visible_conversation_id: null });

    // 回到工作区并打开文档在主栏、对话栏收起：仍不可见；展开右侧对话栏后可见。
    layoutStore.setWorkspaceStageWidth(1100);
    layoutStore.openDocumentInMainPaneWithoutSecondary({ id: 'doc-1', projectId: 'project-1', type: 'markdown' });
    await nextTick();
    expect(reportedVisibilities[reportedVisibilities.length - 1]).toEqual({ window_focused: true, visible_conversation_id: null });

    layoutStore.openConversationInRightPane();
    await nextTick();
    expect(reportedVisibilities[reportedVisibilities.length - 1]).toEqual({ window_focused: true, visible_conversation_id: 'conv-1' });

    // 打开设置弹窗遮住对话区：上报不可见；关闭设置弹窗后恢复可见。
    uiStore.openSettingsModal('conversation');
    await nextTick();
    expect(reportedVisibilities[reportedVisibilities.length - 1]).toEqual({ window_focused: true, visible_conversation_id: null });

    uiStore.closeSettingsModal();
    await nextTick();
    expect(reportedVisibilities[reportedVisibilities.length - 1]).toEqual({ window_focused: true, visible_conversation_id: 'conv-1' });

    // 窗口失焦：如实上报 window_focused: false。
    focusListener?.(false);
    await nextTick();
    expect(reportedVisibilities[reportedVisibilities.length - 1]).toEqual({ window_focused: false, visible_conversation_id: 'conv-1' });

    // App Server 不可用后恢复就绪：主动重新同步当前可见状态。
    const countBeforeReconnect = reportedVisibilities.length;
    backendHealth.applyStatus('restarting');
    await nextTick();
    backendHealth.applyStatus('ok');
    await nextTick();
    expect(reportedVisibilities.length).toBe(countBeforeReconnect + 1);
    expect(reportedVisibilities[reportedVisibilities.length - 1]).toEqual({ window_focused: false, visible_conversation_id: 'conv-1' });
  });

  it('窗口在前台看着别处时显示可点击应用内提示，点击后关闭设置弹窗并直达原对话与决策卡；正看着原对话时不提示', async () => {
    const conversationState = useConversationState();
    const uiStore = useUIStore();

    // 正看着 conv-1 且窗口聚焦：前台应用内提示被抑制。
    conversationState.setActiveConversation('conv-1');
    await nextTick();
    notifyListener?.(sampleNotice({ conversation_id: 'conv-1' }), false);
    expect(shownToasts).toEqual([]);

    // 看着 conv-2 且打开了设置弹窗：收到 conv-1 的决策卡通知，显示可点击提示。
    conversationState.setActiveConversation('conv-2');
    uiStore.openSettingsModal('conversation');
    await nextTick();

    notifyListener?.(
      sampleNotice({
        kind: 'pending_decision',
        counts: { approval: 0, answer: 0, decision: 1 },
        conversation_id: 'conv-1',
        decision_card_id: 'card-42',
        decision_title: '确认配色方案',
        source: { kind: 'delegated' },
      }),
      false,
    );

    expect(shownToasts).toHaveLength(1);
    expect(shownToasts[0]?.text).toBe('项目“交稿”的对话“发布方案”等待你处理决策“确认配色方案”（派出的对话）。');
    expect(shownToasts[0]?.actionLabel).toBe('查看');

    // 点击提示里的“查看”：关闭设置弹窗，打开原对话并携带决策卡号。
    shownToasts[0]?.onOpen();
    expect(uiStore.settingsModalVisible).toBe(false);
    expect(openedConversations).toEqual([{
      conversationId: 'conv-1',
      scope: { kind: 'project', projectId: 'project-1' },
      decisionCardId: 'card-42',
    }]);

    // 点击系统通知（open=true）打开无项目的 Linnya 助手对话（提问通知不带卡号）。
    notifyListener?.(
      sampleNotice({
        kind: 'awaiting_answer',
        counts: { approval: 0, answer: 1, decision: 0 },
        conversation_id: 'assistant-1',
        project_id: null,
        project_name: null,
        conversation_title: '助手提问',
        decision_card_id: null,
        decision_title: null,
        source: { kind: 'external', sender: { entry: 'linnya_cli', name: 'Codex' } },
      }),
      true,
    );
    expect(openedConversations).toHaveLength(2);
    expect(openedConversations[1]).toEqual({
      conversationId: 'assistant-1',
      scope: { kind: 'linnya-assistant' },
    });
  });

  it('停在总览的“等你处理”时不重复提示项目里的新事项，看别的页或来自助手对话时照常提示', async () => {
    const layoutStore = useLayoutStore();
    const workbenchView = useWorkbenchViewStore();
    layoutStore.openBypassView({ type: 'workbench', returning: false });
    workbenchView.enterPage('needs');
    await nextTick();

    notifyListener?.(sampleNotice(), false);
    expect(shownToasts).toHaveLength(0);

    // 助手对话不属于任何项目，总览里看不到它。
    notifyListener?.(sampleNotice({ project_id: null, project_name: null }), false);
    expect(shownToasts).toHaveLength(1);

    // 列表不在眼前：已处理列表、项目页、窗口不在前台。
    workbenchView.openHandled();
    notifyListener?.(sampleNotice(), false);
    workbenchView.enterPage('projects');
    notifyListener?.(sampleNotice(), false);
    workbenchView.enterPage('needs');
    focusListener?.(false);
    notifyListener?.(sampleNotice(), false);
    expect(shownToasts).toHaveLength(4);
  });
});

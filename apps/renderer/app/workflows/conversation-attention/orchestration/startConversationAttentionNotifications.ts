import { computed, effectScope, ref, watch } from 'vue';
import type { ConversationAttentionNotification } from '@app/schemas/conversation-attention';
import { useLocalization } from '@app/localization';
import { useBackendHealthStore } from '@/app/backend-health';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import { formatConversationAttentionNotice } from '@/domains/conversation/features/conversation-activity';
import { createConversationMessageResolver } from '@/domains/conversation/functions/resolveConversationMessage';
import { useConversationState } from '@/domains/conversation/store/conversationState';
import { useWorkbenchViewStore } from '@/domains/workbench';
import {
  getWorkspaceNavigationPort,
  type WorkspaceNavigationScope,
} from '@/shared/ports/workspaceNavigationPort';
import { useUIStore } from '@/shared/stores/ui';
import { resolveVisibleConversationId } from '../functions/resolveVisibleConversationId';

export interface InAppConversationAttentionNotice {
  readonly text: string;
  readonly actionLabel: string;
  readonly onOpen: () => void;
}

function readViewportWidth(): number {
  return typeof globalThis.innerWidth === 'number' ? globalThis.innerWidth : 0;
}

function readInitialWindowFocus(): boolean {
  if (typeof document === 'undefined') return true;
  return document.visibilityState === 'visible' && document.hasFocus();
}

/**
 * 协调对话等待与决策卡通知的渲染端闭环：
 * 1. 如实向 App Server 上报窗口焦点和用户实际可见的对话（覆盖整页、设置弹窗、对话栏收起、失焦、最小化与后台重连）；
 * 2. 用户点了系统通知，或点击前台应用内提示的“查看”按钮时，关闭设置弹窗并用统一导航端口打开目标对话（决策卡附带卡号）。
 */
export function startConversationAttentionNotifications(
  show: (notice: InAppConversationAttentionNotice) => void,
): (() => void) | undefined {
  const bridge = window.electronAPI?.conversationAttention;
  if (!bridge) return undefined;

  const { message } = useLocalization();
  const conversationMessage = createConversationMessageResolver(message);
  const conversationState = useConversationState();
  const layoutStore = useLayoutStore();
  const uiStore = useUIStore();
  const backendHealth = useBackendHealthStore();
  const workbenchView = useWorkbenchViewStore();

  const nativeWindowFocused = ref<boolean>(readInitialWindowFocus());
  const documentVisible = ref<boolean>(typeof document === 'undefined' ? true : document.visibilityState === 'visible');
  const viewportWidth = ref<number>(readViewportWidth());
  const windowFocused = computed(() => nativeWindowFocused.value && documentVisible.value);

  const visibleConversationId = computed(() => resolveVisibleConversationId({
    activeConversationId: conversationState.activeConversationId,
    layoutState: layoutStore.state,
    measuredStageWidth: layoutStore.workspaceStageWidth,
    viewportWidth: viewportWidth.value,
    sidebarOccupiedWidth: uiStore.sidebarVisible ? uiStore.sidebarWidth : 0,
    settingsModalVisible: uiStore.settingsModalVisible,
  }));

  // 用户眼前就是“等你处理”列表：新的一件会直接出现在里面。
  const needsListVisible = computed(() =>
    layoutStore.state.scene.kind === 'workbench'
    && !uiStore.settingsModalVisible
    && workbenchView.page === 'needs'
    && workbenchView.handledScroll === null);

  let lastReportedKey: string | null = null;
  function sendVisibility(force = false): void {
    if (backendHealth.isUnavailable) return;
    const focused = windowFocused.value;
    const visibleId = visibleConversationId.value;
    const key = `${focused ? '1' : '0'}:${visibleId ?? ''}`;
    if (!force && key === lastReportedKey) return;
    lastReportedKey = key;
    void bridge.reportVisibility({
      window_focused: focused,
      visible_conversation_id: visibleId,
    }).catch(error => {
      // 上报失败时清空去重键，方便后续状态变化或重连时重试。
      lastReportedKey = null;
      console.warn('[ConversationAttention] 上报可见对话状态失败', error);
    });
  }

  function openTarget(notification: ConversationAttentionNotification): void {
    if (uiStore.settingsModalVisible) {
      uiStore.closeSettingsModal();
    }
    const scope: WorkspaceNavigationScope = notification.project_id
      ? { kind: 'project', projectId: notification.project_id }
      : { kind: 'linnya-assistant' };
    void getWorkspaceNavigationPort()
      .openConversation({
        conversationId: notification.conversation_id,
        scope,
        ...(notification.decision_card_id ? { decisionCardId: notification.decision_card_id } : {}),
      })
      .catch(error => console.warn('[ConversationAttention] 无法打开通知对应的对话', error));
  }

  const scope = effectScope();
  scope.run(() => {
    watch([windowFocused, visibleConversationId], () => sendVisibility(), { immediate: true });
    watch(() => backendHealth.isUnavailable, unavailable => {
      if (!unavailable) sendVisibility(true);
    });
  });

  const handleResize = () => {
    viewportWidth.value = readViewportWidth();
  };
  const handleVisibilityChange = () => {
    documentVisible.value = document.visibilityState === 'visible';
    if (!documentVisible.value) nativeWindowFocused.value = false;
  };
  const handleWindowFocus = () => {
    nativeWindowFocused.value = true;
  };
  const handleWindowBlur = () => {
    nativeWindowFocused.value = false;
  };
  const handleBeforeUnload = () => {
    void bridge.reportVisibility({ window_focused: false, visible_conversation_id: null }).catch(() => undefined);
  };

  globalThis.addEventListener?.('resize', handleResize);
  globalThis.addEventListener?.('focus', handleWindowFocus);
  globalThis.addEventListener?.('blur', handleWindowBlur);
  globalThis.addEventListener?.('beforeunload', handleBeforeUnload);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }
  const unsubscribeFocus = window.electronAPI?.onWindowFocusState?.(focused => {
    nativeWindowFocused.value = focused;
  });

  const unsubscribeNotify = bridge.onNotify((notification, open) => {
    if (open) {
      openTarget(notification);
      return;
    }
    // 防御上报在途的极短竞态：如果用户此刻已经切回该对话并处于聚焦态，不再弹应用内提示。
    if (windowFocused.value && visibleConversationId.value === notification.conversation_id) return;
    // 列表里已经看得到的不再弹，否则会盖住右下角的提交按钮。没有项目的助手对话不进总览，照常提示。
    if (windowFocused.value && needsListVisible.value && notification.project_id !== null) return;
    show({
      text: formatConversationAttentionNotice(notification, conversationMessage),
      actionLabel: conversationMessage('conversation.attention.action.open'),
      onOpen: () => openTarget(notification),
    });
  });

  return () => {
    unsubscribeNotify();
    unsubscribeFocus?.();
    scope.stop();
    globalThis.removeEventListener?.('resize', handleResize);
    globalThis.removeEventListener?.('focus', handleWindowFocus);
    globalThis.removeEventListener?.('blur', handleWindowBlur);
    globalThis.removeEventListener?.('beforeunload', handleBeforeUnload);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    void bridge.reportVisibility({ window_focused: false, visible_conversation_id: null }).catch(() => undefined);
  };
}

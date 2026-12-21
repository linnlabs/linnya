import { computed, reactive, ref } from 'vue';
import { defineStore } from 'pinia';
import { getRendererPersistStorage } from '../../../shared/persistence/rendererPersistStorage';
import type {
  ActiveDocument,
  BypassView,
  LayoutState,
  SidebarMode,
  SidebarNav,
} from '../definitions/layoutState';
import {
  createInitialLayoutState,
  openBypassViewState,
  openChatWorkspaceState,
  openConversationInMainPaneState,
  openConversationInRightPaneState,
  openDocumentInMainPaneWithoutSecondaryState,
  openDocumentInRightPaneState,
  openDocumentState,
  openEmptyFilesWorkspaceState,
  replaceDocumentInMainPaneState,
  clearActiveDocumentState,
  closeDocumentState,
  setPreferredRightPaneWidthState,
  setSidebarNavState,
  toggleWorkspacePanePlacementState,
  toggleWorkspaceRightPaneVisibilityState,
} from '../functions/layoutStateTransitions';

export const useLayoutStore = defineStore('layout', () => {
  const state = ref<LayoutState>(createInitialLayoutState());
  // 先挂载再读取的 surface 在正文就绪前不能接收输入，也不应计入标签历史。
  const documentOpening = ref(false);
  const setDocumentOpening = (opening: boolean) => {
    documentOpening.value = opening;
  };
  // 跨项目移动命中活动文档时按文档 ID 计数锁定文档区，避免重叠请求过早解锁或误锁其他文档。
  const transferringDocumentLocks = reactive(new Map<string, number>());
  const activeDocumentTransferring = computed(() => (
    state.value.activeDocument !== null
    && transferringDocumentLocks.has(state.value.activeDocument.id)
  ));
  const lockDocumentTransfer = (documentId: string) => {
    transferringDocumentLocks.set(documentId, (transferringDocumentLocks.get(documentId) ?? 0) + 1);
  };
  const unlockDocumentTransfer = (documentId: string) => {
    const remaining = (transferringDocumentLocks.get(documentId) ?? 0) - 1;
    if (remaining > 0) transferringDocumentLocks.set(documentId, remaining);
    else transferringDocumentLocks.delete(documentId);
  };

  const restoreDocumentLayout = (previous: LayoutState) => {
    state.value = {
      ...state.value,
      scene: previous.scene,
      layoutMode: previous.layoutMode,
      activeDocument: previous.activeDocument,
      documentPane: previous.documentPane,
      conversationPane: previous.conversationPane,
    };
  };

  const workspaceStageWidth = ref(0);
  /** 文档栏底部命令条与右下底栏的实测高度，只由 DocumentPane 写入；全局通知条据此避让。 */
  const documentPaneBottomDockHeight = ref(0);
  /** 对话居中版式里输入区的实测高度，由 ChatCentricPage 的对话高度端口写入；全局通知条据此避让。 */
  const conversationComposerHeight = ref(0);
  /**
   * 侧栏按钮收放（或程序改侧栏宽度）的 CSS 过渡正在进行；拖拽分割条不算，拖拽是逐帧硬夹紧的实时布局。
   * 只由 useSidebarAnimationEvents 维护。AppLayout 据此关掉 Header 与右栏的二次过渡，DocumentPane 据此让正文只排视口附近的块。
   */
  const sidebarTransitionActive = ref(false);

  const setSidebarMode = (mode: SidebarMode) => {
    state.value = {
      ...state.value,
      sidebarMode: mode,
    };
  };

  const setSidebarNav = (nav: SidebarNav) => {
    state.value = setSidebarNavState(state.value, nav);
  };

  const openChatWorkspace = () => {
    state.value = openChatWorkspaceState(state.value);
  };

  const openDocument = (document: ActiveDocument) => {
    state.value = openDocumentState(state.value, document);
  };

  const replaceDocumentInMainPane = (document: ActiveDocument) => {
    state.value = replaceDocumentInMainPaneState(state.value, document);
  };

  const openDocumentInMainPaneWithoutSecondary = (document: ActiveDocument) => {
    state.value = openDocumentInMainPaneWithoutSecondaryState(state.value, document);
  };

  const openDocumentInRightPane = (document: ActiveDocument) => {
    state.value = openDocumentInRightPaneState(state.value, document);
  };

  const closeDocument = () => {
    state.value = closeDocumentState(state.value);
  };

  const clearActiveDocument = () => {
    state.value = clearActiveDocumentState(state.value);
  };

  const openEmptyFilesWorkspace = () => {
    state.value = openEmptyFilesWorkspaceState(state.value);
  };

  const openConversationInMainPane = (options?: { secondaryPane?: 'preserve-document' | 'close-document' }) => {
    state.value = openConversationInMainPaneState(state.value, options);
  };

  const openConversationInRightPane = () => {
    state.value = openConversationInRightPaneState(state.value);
  };

  const toggleWorkspacePanePlacement = (preferredRightPaneWidth?: number) => {
    const placementState = toggleWorkspacePanePlacementState(state.value);
    state.value = preferredRightPaneWidth === undefined
      ? placementState
      : setPreferredRightPaneWidthState(placementState, preferredRightPaneWidth);
  };

  const toggleWorkspaceRightPaneVisibility = () => {
    state.value = toggleWorkspaceRightPaneVisibilityState(state.value);
  };

  const setPreferredRightPaneWidth = (width: number) => {
    state.value = setPreferredRightPaneWidthState(state.value, width);
  };

  const setWorkspaceStageWidth = (width: number) => {
    workspaceStageWidth.value = Math.max(0, Math.round(width));
  };

  const setDocumentPaneBottomDockHeight = (height: number) => {
    documentPaneBottomDockHeight.value = height;
  };

  const setConversationComposerHeight = (height: number) => {
    conversationComposerHeight.value = height;
  };

  const setSidebarTransitionActive = (active: boolean) => {
    sidebarTransitionActive.value = active;
  };

  const openBypassView = (bypassView: BypassView) => {
    state.value = openBypassViewState(state.value, bypassView);
  };

  return {
    state,
    documentOpening,
    setDocumentOpening,
    activeDocumentTransferring,
    lockDocumentTransfer,
    unlockDocumentTransfer,
    restoreDocumentLayout,
    workspaceStageWidth,
    documentPaneBottomDockHeight,
    conversationComposerHeight,
    sidebarTransitionActive,
    setSidebarMode,
    setSidebarNav,
    openChatWorkspace,
    openDocument,
    replaceDocumentInMainPane,
    clearActiveDocument,
    openEmptyFilesWorkspace,
    openDocumentInMainPaneWithoutSecondary,
    openDocumentInRightPane,
    closeDocument,
    openConversationInMainPane,
    openConversationInRightPane,
    toggleWorkspacePanePlacement,
    toggleWorkspaceRightPaneVisibility,
    setPreferredRightPaneWidth,
    setWorkspaceStageWidth,
    setDocumentPaneBottomDockHeight,
    setConversationComposerHeight,
    setSidebarTransitionActive,
    openBypassView,
  };
}, {
  persist: {
    key: 'layout-state-v3',
    storage: getRendererPersistStorage(),
    pick: ['state.sidebarNav', 'state.sidebarMode', 'state.workspaceSplit.preferredRightPaneWidth'],
  },
});

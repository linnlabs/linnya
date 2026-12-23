import type {
  ActiveDocument,
  BypassView,
  LayoutState,
  SidebarNav,
} from '../definitions/layoutState';
import { DEFAULT_WORKSPACE_RIGHT_PANE_WIDTH } from '../definitions/workspacePaneGeometry';

interface OpenConversationInMainPaneOptions {
  secondaryPane?: 'preserve-document' | 'close-document';
}

interface OpenDocumentInMainPaneOptions {
  secondaryPane?: 'show-conversation' | 'preserve-conversation' | 'close-conversation';
}

export function createInitialLayoutState(): LayoutState {
  return {
    scene: { kind: 'workspace' },
    layoutMode: 'chat-centric',
    sidebarNav: 'list',
    sidebarMode: 'chat',
    activeDocument: null,
    documentPane: {
      visible: false,
      placement: 'right-pane',
      emptyStateVisible: false,
    },
    conversationPane: {
      visible: false,
    },
    workspaceSplit: {
      preferredRightPaneWidth: DEFAULT_WORKSPACE_RIGHT_PANE_WIDTH,
    },
  };
}

export function setSidebarNavState(state: LayoutState, sidebarNav: SidebarNav): LayoutState {
  return {
    ...cloneState(state),
    sidebarNav,
  };
}

function cloneState(state: LayoutState): LayoutState {
  return {
    ...state,
    activeDocument: state.activeDocument ? { ...state.activeDocument } : null,
    documentPane: { ...state.documentPane },
    conversationPane: { ...state.conversationPane },
    workspaceSplit: { ...state.workspaceSplit },
    scene: { ...state.scene },
  };
}

export function openChatWorkspaceState(state: LayoutState): LayoutState {
  const next = cloneState(state);
  next.scene = { kind: 'workspace' };
  next.layoutMode = 'chat-centric';
  next.activeDocument = null;
  next.documentPane = {
    ...next.documentPane,
    visible: false,
    placement: 'right-pane',
    emptyStateVisible: false,
  };
  next.conversationPane = {
    ...next.conversationPane,
    visible: false,
  };
  return next;
}

export function openDocumentState(state: LayoutState, document: ActiveDocument): LayoutState {
  return openDocumentInMainPaneStateWithOptions(state, document, { secondaryPane: 'show-conversation' });
}

export function replaceDocumentInMainPaneState(state: LayoutState, document: ActiveDocument): LayoutState {
  return openDocumentInMainPaneStateWithOptions(state, document, { secondaryPane: 'preserve-conversation' });
}

export function openDocumentInMainPaneWithoutSecondaryState(
  state: LayoutState,
  document: ActiveDocument,
): LayoutState {
  return openDocumentInMainPaneStateWithOptions(state, document, { secondaryPane: 'close-conversation' });
}

function openDocumentInMainPaneStateWithOptions(
  state: LayoutState,
  document: ActiveDocument,
  options: OpenDocumentInMainPaneOptions,
): LayoutState {
  const next = cloneState(state);
  const shouldPreserveConversation = (
    options.secondaryPane === 'preserve-conversation'
    && state.layoutMode === 'editor-centric'
    && (state.activeDocument !== null || state.documentPane.emptyStateVisible)
  );
  // 对话原来在主栏时“保留对话”是让它退到右栏，而不是关掉。只在窄窗口放不下两栏、点开的文档改进主栏时发生
  // （见 resolveDocumentNavigationPlan）；右栏此时不占位，窗口变宽后对话自动出现，与顶栏“交换位置”一致。
  const conversationYieldsMainPane = (
    options.secondaryPane === 'preserve-conversation'
    && state.layoutMode === 'chat-centric'
  );
  next.scene = { kind: 'workspace' };
  next.layoutMode = 'editor-centric';
  next.activeDocument = { ...document };
  next.documentPane = {
    ...next.documentPane,
    visible: false,
    placement: 'main-pane',
    emptyStateVisible: false,
  };
  next.conversationPane = {
    ...next.conversationPane,
    visible: shouldPreserveConversation
      ? state.conversationPane.visible
      : conversationYieldsMainPane || options.secondaryPane === 'show-conversation',
  };
  return next;
}

export function openDocumentInRightPaneState(state: LayoutState, document: ActiveDocument): LayoutState {
  const next = cloneState(state);
  next.scene = { kind: 'workspace' };
  next.layoutMode = 'chat-centric';
  next.activeDocument = { ...document };
  next.documentPane = {
    ...next.documentPane,
    visible: true,
    placement: 'right-pane',
    emptyStateVisible: false,
  };
  next.conversationPane = {
    ...next.conversationPane,
    visible: false,
  };
  return next;
}

export function openConversationInMainPaneState(
  state: LayoutState,
  options: OpenConversationInMainPaneOptions = {},
): LayoutState {
  const next = cloneState(state);
  const shouldCloseDocument = options.secondaryPane === 'close-document';
  // 文档（或文件空态）原来在主栏时，保留文档是让它退到右栏。只在窄窗口放不下两栏、点开的对话改进主栏时发生
  // （见 resolveConversationNavigationPlan）；右栏此时不占位，窗口变宽后文档自动出现。
  const documentYieldsMainPane = (
    !shouldCloseDocument
    && state.layoutMode === 'editor-centric'
    && (state.activeDocument !== null || state.documentPane.emptyStateVisible)
  );
  next.scene = { kind: 'workspace' };
  next.layoutMode = 'chat-centric';
  next.activeDocument = shouldCloseDocument ? null : next.activeDocument;
  next.documentPane = {
    ...next.documentPane,
    visible: shouldCloseDocument ? false : documentYieldsMainPane || next.documentPane.visible,
    placement: 'right-pane',
    emptyStateVisible: shouldCloseDocument ? false : next.documentPane.emptyStateVisible,
  };
  next.conversationPane = {
    ...next.conversationPane,
    visible: false,
  };
  return next;
}

export function openConversationInRightPaneState(state: LayoutState): LayoutState {
  if (!state.activeDocument && !state.documentPane.emptyStateVisible) {
    return openConversationInMainPaneState(state, { secondaryPane: 'close-document' });
  }

  const next = cloneState(state);
  next.scene = { kind: 'workspace' };
  next.layoutMode = 'editor-centric';
  next.documentPane = {
    ...next.documentPane,
    visible: false,
    placement: 'main-pane',
  };
  next.conversationPane = {
    ...next.conversationPane,
    visible: true,
  };
  return next;
}

export function toggleWorkspacePanePlacementState(state: LayoutState): LayoutState {
  if (!state.activeDocument && !state.documentPane.emptyStateVisible) {
    return cloneState(state);
  }

  if (!state.activeDocument) {
    const next = cloneState(state);
    if (state.layoutMode === 'chat-centric') {
      next.layoutMode = 'editor-centric';
      next.documentPane = {
        ...next.documentPane,
        visible: false,
        placement: 'main-pane',
      };
      next.conversationPane = {
        ...next.conversationPane,
        visible: true,
      };
      return next;
    }

    next.layoutMode = 'chat-centric';
    next.documentPane = {
      ...next.documentPane,
      visible: true,
      placement: 'right-pane',
    };
    next.conversationPane = {
      ...next.conversationPane,
      visible: false,
    };
    return next;
  }

  if (state.layoutMode === 'chat-centric') {
    return openDocumentState(state, state.activeDocument);
  }

  return openDocumentInRightPaneState(state, state.activeDocument);
}

export function toggleWorkspaceRightPaneVisibilityState(state: LayoutState): LayoutState {
  const next = cloneState(state);
  if (!next.activeDocument && !next.documentPane.emptyStateVisible) {
    return next;
  }

  if (next.layoutMode === 'chat-centric') {
    next.documentPane = {
      ...next.documentPane,
      visible: !next.documentPane.visible,
      placement: 'right-pane',
    };
    next.conversationPane = {
      ...next.conversationPane,
      visible: false,
    };
    return next;
  }

  next.documentPane = {
    ...next.documentPane,
    visible: false,
    placement: 'main-pane',
  };
  next.conversationPane = {
    ...next.conversationPane,
    visible: !next.conversationPane.visible,
  };
  return next;
}

export function closeDocumentState(state: LayoutState): LayoutState {
  const next = cloneState(state);
  next.scene = { kind: 'workspace' };
  next.layoutMode = 'chat-centric';
  next.activeDocument = null;
  next.documentPane = {
    ...next.documentPane,
    visible: false,
    placement: 'right-pane',
    emptyStateVisible: false,
  };
  next.conversationPane = {
    ...next.conversationPane,
    visible: false,
  };
  return next;
}

export function clearActiveDocumentState(state: LayoutState): LayoutState {
  const next = cloneState(state);
  next.activeDocument = null;
  next.documentPane = {
    ...next.documentPane,
    visible: false,
    emptyStateVisible: false,
  };
  return next;
}

export function openEmptyFilesWorkspaceState(state: LayoutState): LayoutState {
  const next = cloneState(state);
  next.scene = { kind: 'workspace' };
  next.activeDocument = null;
  next.documentPane = next.layoutMode === 'chat-centric'
    ? {
        ...next.documentPane,
        visible: true,
        placement: 'right-pane',
        emptyStateVisible: true,
      }
    : {
        ...next.documentPane,
        visible: false,
        placement: 'main-pane',
        emptyStateVisible: true,
      };
  return next;
}

export function setPreferredRightPaneWidthState(state: LayoutState, width: number): LayoutState {
  const next = cloneState(state);
  next.workspaceSplit = {
    preferredRightPaneWidth: Number.isFinite(width)
      ? Math.max(0, Math.round(width))
      : DEFAULT_WORKSPACE_RIGHT_PANE_WIDTH,
  };
  return next;
}

export function openBypassViewState(state: LayoutState, bypassView: BypassView): LayoutState {
  const next = cloneState(state);
  switch (bypassView.type) {
    case 'knowledge-base':
      next.scene = { kind: 'knowledge-base' };
      break;
    case 'plugin-store':
      next.scene = { kind: 'plugin-store' };
      break;
    case 'project-overview':
      next.scene = { kind: 'project-overview', projectId: bypassView.projectId };
      break;
    case 'scheduled-tasks':
      next.scene = {
        kind: 'scheduled-tasks',
        projectId: bypassView.projectId,
        scheduledTaskId: bypassView.scheduledTaskId,
        visit: state.scene.kind === 'scheduled-tasks' ? state.scene.visit + 1 : 0,
      };
      break;
    case 'workbench':
      next.scene = { kind: 'workbench', returning: bypassView.returning };
      break;
    case 'custom-agents':
      next.scene = {
        kind: 'custom-agents',
        projectId: bypassView.projectId,
        agentId: bypassView.agentId,
        visit: state.scene.kind === 'custom-agents' ? state.scene.visit + 1 : 0,
      };
      break;
  }
  // 整页没有打开的文档：文档会话在进入前已经停用，留着 activeDocument 会让顶栏、快捷键和侧栏
  // 继续操作一个没有会话的编辑器，输入的内容无法保存。原来的文档由 workspaceReturnStore 记住。
  next.activeDocument = null;
  next.documentPane = {
    ...next.documentPane,
    visible: false,
    emptyStateVisible: false,
  };
  next.conversationPane = {
    ...next.conversationPane,
    visible: false,
  };
  return next;
}

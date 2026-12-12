import { nextTick, watch } from 'vue';
import { onNextPaint } from '@linnya/renderer-ui';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import type { ActiveDocument, LayoutState } from '@/app/layout/definitions/layoutState';
import {
  resolveConversationNavigationPlan,
  resolveDocumentNavigationPlan,
} from '@/app/layout/functions/workspacePaneNavigationPlan';
import {
  computeWorkspacePanePlacementSwapPreferredWidth,
  resolveWorkspaceStageAvailableWidth,
} from '@/app/layout/functions/workspacePaneGeometry';
import { useSidebarLayoutWidth } from '@/app/layout/composables/useSidebarLayoutWidth';
import {
  areNavigationScopesEqual,
  useNavigationScope,
  type NavigationScope,
} from '@/app/navigation';
import { useFileStore } from '@/app/active-document';
import type {
  WorkspaceDocumentNavigationRequest,
  WorkspaceNavigationDocumentType,
  WorkspaceNavigationPort,
  WorkspaceNavigationScope,
} from '@/shared/ports/workspaceNavigationPort';
import { getDocumentSurfaceRuntimePort } from '@/shared/ports/documentSurfaceRuntimePort';
import {
  activateFileSession, deactivateFileSession, getActiveFileSession, isFileSessionOpen,
  saveDeactivateThen, type FileSessionDescriptor,
} from '@/domains/workspace/services/file-manager';
import { getDocumentRuntimeLoaderByActiveType, getDocumentTypeByActiveType, getDocumentTypeByNodeType, getApplicationSurface, useRendererPluginRegistryRevision } from '@/app/plugins/registry';
import type {
  DocumentRuntimeLoaderContribution,
  DocumentRuntimeLoadRequest,
  DocumentTypeContribution,
} from '@/app/plugins/types';
import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';
import { useWorkspaceTree } from '@/domains/workspace/tree';
import { useHistoryLoader } from '@/domains/conversation/history/loader';
import type { HistoryLoadingIntent } from '@/domains/conversation/history/definitions/historyLoader';
import { useAssistantStore } from '@/domains/conversation/store/assistantStore';
import { useProjectKnowledgeBaseModalStore } from '@/domains/workspace/features/project-overview/store/projectKnowledgeBaseModalStore';

interface DocumentOpenIntent {
  controller: AbortController;
  restoring?: boolean;
  previous?: DocumentRecoveryPoint;
  opening?: Promise<void>;
}

interface DocumentRecoveryPoint {
  layout: LayoutState;
  scope: NavigationScope;
  session: FileSessionDescriptor | null;
  displayName: string | null;
}

let currentDocumentOpenIntent: DocumentOpenIntent | null = null;
let panePlacementSwapTransitionToken = 0;

/**
 * 点击这一刻工作区舞台的可用宽度，用来判断点开的内容能不能放进右栏。
 * 从项目概览等整页点文件时舞台还没挂载，实测宽度为 0，按窗口宽减侧栏估算，规则与 Header 共用。
 */
function readWorkspaceStageAvailableWidth(): number {
  return resolveWorkspaceStageAvailableWidth({
    measuredStageWidth: useLayoutStore().workspaceStageWidth,
    viewportWidth: globalThis.innerWidth,
    sidebarOccupiedWidth: useSidebarLayoutWidth().sidebarOccupiedWidth.value,
  });
}

function runWithoutWorkspacePanePlacementTransition(action: () => void): void {
  const body = globalThis.document?.body;
  if (!body) {
    action();
    return;
  }

  const token = panePlacementSwapTransitionToken + 1;
  panePlacementSwapTransitionToken = token;
  body.classList.add('workspace-pane-placement-swapping');

  try {
    action();
  } finally {
    // 交换主/侧 pane 是语义位置切换，不能播放展开/折叠动画；
    // 等浏览器完成本次布局提交后再恢复普通右侧栏动画。
    onNextPaint(() => {
      if (panePlacementSwapTransitionToken === token) {
        body.classList.remove('workspace-pane-placement-swapping');
      }
    });
  }
}

function beginDocumentOpenIntent(): DocumentOpenIntent {
  currentDocumentOpenIntent?.controller.abort();
  const intent: DocumentOpenIntent = {
    controller: new AbortController(),
  };
  currentDocumentOpenIntent = intent;
  return intent;
}

function cancelDocumentOpenIntent(): void {
  const intent = currentDocumentOpenIntent;
  currentDocumentOpenIntent = null;
  intent?.controller.abort();
  // 离开文档区的导航自己接管布局，不能把未打开的文档留给旁路场景。
  if (intent?.opening) {
    const layout = useLayoutStore();
    if (layout.documentOpening) {
      layout.clearActiveDocument();
      layout.setDocumentOpening(false);
    }
  }
}

/** 同项目聚焦或打开对话会保留文档区，须等被取消的打开恢复原会话。 */
async function cancelAndRestoreDocument(): Promise<void> {
  const intent = currentDocumentOpenIntent;
  if (!intent?.restoring) intent?.controller.abort();
  await intent?.opening;
}

function isCurrentDocumentOpenIntent(intent: DocumentOpenIntent): boolean {
  return currentDocumentOpenIntent === intent && !intent.controller.signal.aborted;
}

async function waitForDocumentSurfaceIntent(intent: DocumentOpenIntent, document: ActiveDocument): Promise<boolean> {
  try {
    await getDocumentSurfaceRuntimePort().waitForSurfaceReady(document, {
      signal: intent.controller.signal,
    });
  } catch (error) {
    if (intent.controller.signal.aborted) {
      return false;
    }
    throw error;
  }

  return isCurrentDocumentOpenIntent(intent);
}

function resolveDocumentType(type: WorkspaceNavigationDocumentType): DocumentTypeContribution {
  const documentType = getDocumentTypeByActiveType(type);
  if (!documentType) {
    throw new Error(`[workspaceNavigation] unsupported document type: ${type}`);
  }
  if (!useEnabledPluginsStore().isPluginEnabled(documentType.pluginId)) {
    throw new Error(`[workspaceNavigation] document type plugin disabled: ${documentType.pluginId}`);
  }
  return documentType;
}

function getRequiredDocumentRuntimeLoader(
  documentType: DocumentTypeContribution,
): DocumentRuntimeLoaderContribution {
  const loader = getDocumentRuntimeLoaderByActiveType(
    documentType.activeDocumentType,
    useEnabledPluginsStore().enabledPluginIds,
  );
  if (!loader) {
    throw new Error(`[workspaceNavigation] ${documentType.activeDocumentType} is not registered for runtime loading`);
  }
  return loader;
}

function cloneNavigationScope(scope: NavigationScope): NavigationScope {
  return scope.kind === 'project'
    ? { kind: 'project', projectId: scope.projectId }
    : { kind: 'linnya-assistant' };
}

function resolveDocumentProjectId(request: WorkspaceDocumentNavigationRequest): string {
  if (request.projectId) return request.projectId;

  const treeStore = useWorkspaceTree();
  const node = treeStore.findNodeById(request.documentId);
  if (node?.projectId) return node.projectId;

  const navigationScope = useNavigationScope();
  if (navigationScope.currentProjectId) return navigationScope.currentProjectId;

  throw new Error('[workspaceNavigation] projectId is required when opening a workspace document');
}

function setNavigationScope(scope: WorkspaceNavigationScope): void {
  const navigationScope = useNavigationScope();
  if (scope.kind === 'project') {
    navigationScope.enterProject(scope.projectId);
    return;
  }
  navigationScope.enterLinnyaAssistant();
}

function setWorkspaceView(scope: WorkspaceNavigationScope): void {
  useProjectKnowledgeBaseModalStore().close();
  setNavigationScope(scope);
}

/**
 * active page 离开当前项目后进入文件空态。
 * 中文说明：此路径不能再次保存已经删除或转移的 page；调用方必须先完成 file-manager deactivate。
 */
export function showEmptyProjectFilesAfterRemoval(projectId: string): void {
  cancelDocumentOpenIntent();
  setWorkspaceView({ kind: 'project', projectId });
  useLayoutStore().openEmptyFilesWorkspace();
}

async function leaveDocumentRuntimeThen(action: () => void | Promise<void>): Promise<void> {
  cancelDocumentOpenIntent();
  await saveDeactivateThen(action);
}

async function saveCurrentSessionBeforeReplacingSurface(
  nextSession: { documentId: string; type: string } | null
): Promise<void> {
  const activeSession = getActiveFileSession();
  if (!activeSession) return;
  if (
    nextSession
    && activeSession.documentId === nextSession.documentId
    && activeSession.type === nextSession.type
  ) {
    return;
  }

  // 旧文档 surface 仍挂载时先完成保存和 deactivate。
  // 如果先切 layoutStore.activeDocument，MarkdownEditorPage 会被卸载，
  // 随后的 view-switch 保存就拿不到 editor runtime。
  await saveDeactivateThen(async () => {});
}

async function loadDocumentSurface(
  intent: DocumentOpenIntent,
  document: ActiveDocument,
  documentType: DocumentTypeContribution,
  session: FileSessionDescriptor | null,
  loadRequest: DocumentRuntimeLoadRequest,
  mount: () => void,
): Promise<void> {
  const fileStore = useFileStore();
  const activate = (descriptor: FileSessionDescriptor) =>
    activateFileSession({ ...descriptor, openSignal: intent.controller.signal });

  // 部分插件挂载时就读取会话上下文，Markdown 等则需要先挂载才能装入正文。
  if (session && documentType.deferSurfaceUntilOpen) {
    await activate(session);
    if (!isCurrentDocumentOpenIntent(intent)) return;
  }
  mount();
  await nextTick();
  if (!await waitForDocumentSurfaceIntent(intent, document)) return;
  if (!session) {
    fileStore.setFilePath(document.id, loadRequest.displayName);
    await nextTick();
    if (isCurrentDocumentOpenIntent(intent)) {
      await getRequiredDocumentRuntimeLoader(documentType).load(loadRequest);
    }
  } else if (!documentType.deferSurfaceUntilOpen) {
    await activate(session);
  }
}

async function restorePreviousDocument(intent: DocumentOpenIntent, previous: DocumentRecoveryPoint): Promise<void> {
  const layout = useLayoutStore();
  const document = previous.layout.activeDocument;
  const mount = () => layout.restoreDocumentLayout(previous.layout);
  // 延迟挂载的会话可能已经打开，但 surface 等待超时。关闭它时不能保存未就绪的编辑器。
  if (getActiveFileSession()) await deactivateFileSession();
  if (currentDocumentOpenIntent !== intent) return;
  useFileStore().setFilePath(null);
  setNavigationScope(previous.scope);
  if (!document || previous.layout.scene.kind !== 'workspace') {
    mount();
    return;
  }

  const type = resolveDocumentType(document.type);
  // 删除或转移后的继任导航没有可恢复的旧会话，不能重新挂回已移除的文档。
  if (type.fileSessionType && !previous.session) {
    layout.clearActiveDocument();
    return;
  }
  await loadDocumentSurface(intent, document, type, previous.session, {
    documentId: document.id, projectId: document.projectId, displayName: previous.displayName, parentId: null,
  }, mount);
}

function openWorkspaceDocument(
  request: WorkspaceDocumentNavigationRequest,
  mode: 'document' | 'target',
): Promise<void> {
  const target = mode === 'target';
  const projectId = resolveDocumentProjectId(request);
  const documentType = resolveDocumentType(request.type);
  const layout = useLayoutStore();
  // 连点时传递最后一次成功打开的恢复点，不能把前一个尚未就绪的目标当成原文档。
  const previous = currentDocumentOpenIntent?.previous ?? {
    layout: layout.state,
    scope: cloneNavigationScope(useNavigationScope().currentScope),
    session: getActiveFileSession(),
    displayName: useFileStore().currentFileName,
  };
  const intent = beginDocumentOpenIntent();
  intent.previous = previous;
  const document = { id: request.documentId, projectId, type: request.type };
  const scope: NavigationScope = { kind: 'project', projectId };
  const plan = resolveDocumentNavigationPlan(
    previous.layout,
    areNavigationScopesEqual(previous.scope, scope),
    readWorkspaceStageAvailableWidth(),
  );
  const loadRequest: DocumentRuntimeLoadRequest = {
    documentId: document.id, projectId, displayName: request.displayName ?? null,
    parentId: request.parentId ?? null,
    ...(request.parameters ? { parameters: request.parameters } : {}),
  };
  const session: FileSessionDescriptor | null = documentType.fileSessionType ? {
    documentId: document.id,
    displayName: loadRequest.displayName,
    type: documentType.fileSessionType,
    payload: {
      projectId, parentId: loadRequest.parentId, navigationParameters: request.parameters,
      ...(!target ? { surfacePlacement: plan.placement } : {}),
    },
  } : null;
  const mount = () => {
    if (target) {
      layout.openDocument(document);
      // 引用跳转的组件挂载时就需要读取目标身份，失败时由同一恢复流程清理。
      useFileStore().setFilePath(document.id, loadRequest.displayName);
    } else if (plan.placement === 'right-pane') layout.openDocumentInRightPane(document);
    else if (plan.closeSecondaryPane) layout.openDocumentInMainPaneWithoutSecondary(document);
    else layout.replaceDocumentInMainPane(document);
  };

  async function finish(committed: boolean): Promise<void> {
    // 后续点击已接管时，旧请求既不能回滚布局，也不能解除新目标的输入锁。
    if (currentDocumentOpenIntent !== intent) return;
    try {
      if (!committed && layout.documentOpening) {
        intent.restoring = true;
        intent.controller = new AbortController();
        await restorePreviousDocument(intent, previous);
      }
    } catch (error) {
      // 原文档也无法再打开时，不让恢复失败的编辑器成为新的无会话表面。
      if (currentDocumentOpenIntent === intent) {
        layout.clearActiveDocument();
        await deactivateFileSession();
        throw error;
      }
    } finally {
      if (currentDocumentOpenIntent === intent) {
        currentDocumentOpenIntent = null;
        layout.setDocumentOpening(false);
      }
    }
  }

  async function run(): Promise<void> {
    let committed = false;
    try {
      await saveCurrentSessionBeforeReplacingSurface(target ? null : session);
      if (currentDocumentOpenIntent !== intent) return;
      layout.setDocumentOpening(true);
      if (!isCurrentDocumentOpenIntent(intent)) return;
      setWorkspaceView(scope);
      if (!target && session && isFileSessionOpen(document.id, session.type)) {
        mount();
      } else {
        await loadDocumentSurface(intent, document, documentType, session, loadRequest, mount);
      }
      if (!isCurrentDocumentOpenIntent(intent)) return;
      if (!target && plan.closeSecondaryPane) useAssistantStore().clearActiveConversation();
      committed = true;
    } catch (error) {
      if (!intent.controller.signal.aborted) throw error;
    } finally {
      await finish(committed);
    }
  }

  intent.opening = run();
  return intent.opening;
}

export function createWorkspaceNavigation(): WorkspaceNavigationPort {
  const port: WorkspaceNavigationPort = {
    async openWorkspace(scope) {
      const layoutStore = useLayoutStore();
      const navigationScope = useNavigationScope();
      const isSameScope = areNavigationScopesEqual(navigationScope.currentScope, scope);
      const isAlreadyInWorkspace = layoutStore.state.scene.kind === 'workspace';

      if (isSameScope && isAlreadyInWorkspace) {
        if (currentDocumentOpenIntent) await cancelAndRestoreDocument();
        // 中文说明：重复进入当前工作区只是聚焦项目壳，不能重置正在查看的对话或文件。
        setWorkspaceView(scope);
        if (scope.kind === 'linnya-assistant') {
          layoutStore.setSidebarNav('list');
        }
        return;
      }

      await leaveDocumentRuntimeThen(() => {
        setWorkspaceView(scope);
        layoutStore.openChatWorkspace();
        if (scope.kind === 'linnya-assistant') {
          layoutStore.setSidebarNav('list');
        }
      });
    },

    async openEmptyProjectFiles(projectId) {
      await leaveDocumentRuntimeThen(() => {
        setWorkspaceView({ kind: 'project', projectId });
        useLayoutStore().openEmptyFilesWorkspace();
      });
    },

    async openKnowledgeBase() {
      const enabled = useEnabledPluginsStore();
      const surface = getApplicationSurface('knowledge-base', enabled.enabledPluginIds);
      if (!surface) throw new Error('知识库插件当前不可用');
      const revision = useRendererPluginRegistryRevision().value;
      await leaveDocumentRuntimeThen(async () => {
        // 保存等待期间可能停用/换版；旧打开动作不能重新挂回已撤销的页面。
        if (revision !== useRendererPluginRegistryRevision().value
          || getApplicationSurface('knowledge-base', enabled.enabledPluginIds) !== surface) return;
        const intent = beginDocumentOpenIntent();
        const stop = watch([useRendererPluginRegistryRevision(), () => enabled.enabledPluginIds], () => {
          if (getApplicationSurface('knowledge-base', enabled.enabledPluginIds) !== surface) intent.controller.abort();
        }, { flush: 'sync' });
        try {
          await surface.contribution.prepare?.(intent.controller.signal);
          if (!isCurrentDocumentOpenIntent(intent)) return;
          useProjectKnowledgeBaseModalStore().close();
          useLayoutStore().openBypassView({ type: 'knowledge-base' });
        } catch (error) {
          if (!intent.controller.signal.aborted) throw error;
        } finally {
          stop();
          if (currentDocumentOpenIntent === intent) currentDocumentOpenIntent = null;
        }
      });
    },

    async openProjectOverview(projectId) {
      await leaveDocumentRuntimeThen(() => {
        const layoutStore = useLayoutStore();
        useProjectKnowledgeBaseModalStore().close();
        setNavigationScope({ kind: 'project', projectId });
        layoutStore.setSidebarNav('project');
        layoutStore.openBypassView({ type: 'project-overview', projectId });
      });
    },

    async openScheduledTasks({ projectId, scheduledTaskId = null }) {
      await leaveDocumentRuntimeThen(() => {
        const layoutStore = useLayoutStore();
        useProjectKnowledgeBaseModalStore().close();
        if (projectId) {
          setNavigationScope({ kind: 'project', projectId });
          layoutStore.setSidebarNav('project');
        } else {
          layoutStore.setSidebarNav('list');
        }
        layoutStore.openBypassView({ type: 'scheduled-tasks', projectId, scheduledTaskId });
      });
    },

    async openPluginStore() {
      await leaveDocumentRuntimeThen(() => {
        const layoutStore = useLayoutStore();
        useProjectKnowledgeBaseModalStore().close();
        layoutStore.setSidebarNav('list');
        layoutStore.openBypassView({ type: 'plugin-store' });
      });
    },

    toggleWorkspacePanePlacement() {
      const layoutStore = useLayoutStore();
      const swappedRightPaneWidth = computeWorkspacePanePlacementSwapPreferredWidth(
        layoutStore.state,
        layoutStore.workspaceStageWidth,
      );
      runWithoutWorkspacePanePlacementTransition(() => {
        layoutStore.toggleWorkspacePanePlacement(swappedRightPaneWidth);
      });
    },

    toggleWorkspaceRightPaneVisibility() {
      const layoutStore = useLayoutStore();
      layoutStore.toggleWorkspaceRightPaneVisibility();
    },

    async closeWorkspaceDocument() {
      const layoutStore = useLayoutStore();
      const activeDocumentProjectId = layoutStore.state.activeDocument?.projectId ?? null;
      cancelDocumentOpenIntent();

      await saveDeactivateThen(async () => {
        layoutStore.closeDocument();
        if (activeDocumentProjectId) {
          setWorkspaceView({ kind: 'project', projectId: activeDocumentProjectId });
          layoutStore.openChatWorkspace();
          return;
        }
        setWorkspaceView({ kind: 'linnya-assistant' });
        layoutStore.openChatWorkspace();
      });
    },

    async openDocumentByNodeType({ nodeType, ...request }) {
      const documentType = getDocumentTypeByNodeType(nodeType);
      if (!documentType) throw new Error(`[workspaceNavigation] unsupported document node type: ${nodeType}`);
      // 引用只知道持久nodeType；复用正式打开链，仍等待旧文档保存并核对插件可用性。
      await port.openDocumentTarget({ ...request, type: documentType.activeDocumentType });
    },

    async openDocumentTarget(request) {
      await openWorkspaceDocument(request, 'target');
    },

    async openConversation(request) {
      const layoutStore = useLayoutStore();
      const navigationScope = useNavigationScope();
      const historyLoaderStore = useHistoryLoader();
      const previous = currentDocumentOpenIntent?.previous;
      const plan = resolveConversationNavigationPlan(
        previous?.layout ?? layoutStore.state,
        areNavigationScopesEqual(previous?.scope ?? navigationScope.currentScope, request.scope),
        readWorkspaceStageAvailableWidth(),
      );
      const initialConversation = request.initialConversation
        ? {
            title: request.initialConversation.title,
            created_at: request.initialConversation.createdAt,
            last_event_at: request.initialConversation.lastEventAt,
            user_message_count: request.initialConversation.userMessageCount,
            project_id: request.initialConversation.projectId,
            mode: request.initialConversation.mode,
          }
        : null;
      const applyConversationLayout = () => {
        if (plan.placement === 'right-pane') {
          layoutStore.openConversationInRightPane();
          return;
        }

        layoutStore.openConversationInMainPane({
          secondaryPane: plan.closeSecondaryPane ? 'close-document' : 'preserve-document',
        });
      };

      let loadingIntent: HistoryLoadingIntent | null = null;
      const beginHistoryLoadingIntent = () => {
        loadingIntent = historyLoaderStore.beginConversationLoadingIntent(request.conversationId, {
          initialConversation,
        });
      };

      if (plan.closeSecondaryPane && (layoutStore.state.activeDocument || previous)) {
        await leaveDocumentRuntimeThen(() => {
          beginHistoryLoadingIntent();
          setWorkspaceView(request.scope);
          applyConversationLayout();
        });
      } else {
        if (currentDocumentOpenIntent) await cancelAndRestoreDocument();
        beginHistoryLoadingIntent();
        setWorkspaceView(request.scope);
        applyConversationLayout();
      }
      const loadResult = await historyLoaderStore.loadConversation(request.conversationId, {
        initialConversation,
        loadingIntent,
      });
      /**
       * 删除或更新的导航世代可能在加载等待期间取得控制权。
       * 只有真正提交的世代才能更新持久的最近对话，否则会把已删除身份重新写回。
       */
      if (loadResult.status === 'committed') {
        navigationScope.rememberLastActiveConversation(request.scope, request.conversationId);
      }
    },

    async openDocument(request) {
      await openWorkspaceDocument(request, 'document');
    },
  };
  return port;
}

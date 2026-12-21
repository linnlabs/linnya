import { startMarkdownOpeningRead } from '@/domains/editor/features/document-session/opening';
import { nextTick, watch } from 'vue';
import { onNextPaint } from '@linnya/renderer-ui';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import type { ActiveDocument, LayoutState } from '@/app/layout/definitions/layoutState';
import { openChatWorkspaceState } from '@/app/layout/functions/layoutStateTransitions';
import {
  resolveConversationNavigationPlan,
  resolveDocumentNavigationPlan,
  type WorkspacePaneNavigationPlan,
} from '@/app/layout/functions/workspacePaneNavigationPlan';
import {
  computeWorkspacePanePlacementSwapPreferredWidth,
  resolveWorkspaceStageAvailableWidth,
} from '@/app/layout/functions/workspacePaneGeometry';
import { useWorkspaceReturnStore } from '@/app/layout/store/workspaceReturnStore';
import { useWorkbenchReturnStore } from '@/app/layout/store/workbenchReturnStore';
import type { WorkspaceReturnPoint } from '@/app/layout/definitions/workspaceReturn';
import { readWorkspaceReturnPlan } from './readWorkspaceReturnPlan';
import { useSidebarLayoutWidth } from '@/app/layout/composables/useSidebarLayoutWidth';
import {
  areNavigationScopesEqual,
  useNavigationScope,
  type NavigationScope,
} from '@/app/navigation';
import { useFileStore } from '@/app/active-document';
import { useNotificationStore } from '@/app/notification';
import { resolveCurrentWorkspaceMessage } from '@/domains/workspace/functions/resolveCurrentWorkspaceMessage';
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
import { startDraftConversation } from '@/domains/conversation/services/orchestration/startDraftConversation';
import {
  clearDecisionCardJump,
  requestDecisionCardJump,
} from '@/domains/conversation/features/decision-cards/navigation';
import { useProjectKnowledgeBaseModalStore } from '@/domains/workspace/features/project-overview/store/projectKnowledgeBaseModalStore';

interface DocumentOpenIntent {
  controller: AbortController;
  restoring?: boolean;
  previous?: DocumentRecoveryPoint;
  /** 结果表示目标是否真正打开；被后一次导航接管时为 false。 */
  opening?: Promise<boolean>;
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

/** 最后一次稳定的画面。连点时传递最初的恢复点，不能把尚未就绪的目标当成原文档。 */
function readRecoveryPoint(): DocumentRecoveryPoint {
  return currentDocumentOpenIntent?.previous ?? {
    layout: useLayoutStore().state,
    scope: cloneNavigationScope(useNavigationScope().currentScope),
    session: getActiveFileSession(),
    displayName: useFileStore().currentFileName,
  };
}

function isFullPage(layout: LayoutState): boolean {
  return layout.scene.kind !== 'workspace';
}

/**
 * 判断“点开的内容放哪里”所依据的工作区。
 * 整页打开时工作区已经收起，以进入整页前的布局和范围为准，点开的内容会放回原来的位置。
 */
function readWorkspaceBase(current: WorkspaceReturnPoint): WorkspaceReturnPoint {
  return isFullPage(current.layout) ? useWorkspaceReturnStore().point ?? current : current;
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

/** 进入整页：先记下工作区原样，再保存并收起文档。整页之间切换时保留最初的返回点。 */
async function enterFullPage(enter: () => void | Promise<void>): Promise<void> {
  const { layout, scope } = readRecoveryPoint();
  await leaveDocumentRuntimeThen(async () => {
    if (!isFullPage(layout)) useWorkspaceReturnStore().remember({ layout, scope });
    // 从工作台点进概览、定时任务仍可返回工作台；从别处主动去另一个整页，说明工作台那一趟已经结束。
    if (layout.scene.kind !== 'workbench') useWorkbenchReturnStore().clear();
    await enter();
  });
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
  // 到这里旧会话已成功关闭。复用拆卸和挂载 DOM 的时间读取目标，不让保存失败产生新会话。
  const release = session?.type === 'markdown'
    ? startMarkdownOpeningRead(document.id, intent.controller.signal)
    : undefined;
  try {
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
  } finally {
    release?.();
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
  /** 从整页返回时按原布局挂载，不重新判断文档放在哪一栏。 */
  restoreLayout?: () => void,
): Promise<boolean> {
  const target = mode === 'target';
  const projectId = resolveDocumentProjectId(request);
  const documentType = resolveDocumentType(request.type);
  const layout = useLayoutStore();
  const previous = readRecoveryPoint();
  const base = readWorkspaceBase(previous);
  const intent = beginDocumentOpenIntent();
  intent.previous = previous;
  const document = { id: request.documentId, projectId, type: request.type };
  const scope: NavigationScope = { kind: 'project', projectId };
  const plan = resolveDocumentNavigationPlan(
    base.layout,
    areNavigationScopesEqual(base.scope, scope),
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
    if (restoreLayout) {
      restoreLayout();
      return;
    }
    // 整页里点开文档：先摆回离开前的两栏，再把点开的文档换进去，原来可见的侧边对话得以保留。
    if (isFullPage(layout.state)) layout.restoreDocumentLayout(base.layout);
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

  async function run(): Promise<boolean> {
    let committed = false;
    try {
      await saveCurrentSessionBeforeReplacingSurface(target ? null : session);
      if (currentDocumentOpenIntent !== intent) return false;
      layout.setDocumentOpening(true);
      if (!isCurrentDocumentOpenIntent(intent)) return false;
      setWorkspaceView(scope);
      if (!target && session && isFileSessionOpen(document.id, session.type)) {
        mount();
      } else {
        await loadDocumentSurface(intent, document, documentType, session, loadRequest, mount);
      }
      if (!isCurrentDocumentOpenIntent(intent)) return false;
      if (!target && !restoreLayout && plan.closeSecondaryPane) useAssistantStore().clearActiveConversation();
      committed = true;
    } catch (error) {
      if (!intent.controller.signal.aborted) throw error;
    } finally {
      await finish(committed);
    }
    return committed;
  }

  intent.opening = run();
  return intent.opening;
}

/**
 * 把工作区恢复成进入整页前的样子。文档走正式打开流程重新载入，不能只把布局翻回来：
 * 会话在进入整页时已经停用，没有会话的编辑器收下的输入无法保存。
 * 返回 false 表示等待期间用户已经去了别处，调用方不能继续后面的导航。
 */
async function restoreWorkspace(
  point: WorkspaceReturnPoint,
  options: { readonly restoreSidebar: boolean },
): Promise<boolean> {
  const layout = useLayoutStore();
  const plan = readWorkspaceReturnPlan(point);
  const mount = (state: LayoutState) => {
    layout.restoreDocumentLayout(state);
    if (options.restoreSidebar) layout.setSidebarNav(point.layout.sidebarNav);
  };
  if (plan.document) {
    const { document, tab } = plan;
    const notifications = useNotificationStore();
    const revision = notifications.errorRevision;
    try {
      return await openWorkspaceDocument({
        documentId: document.id, type: document.type, projectId: document.projectId,
        displayName: tab?.displayName ?? null, parentId: tab?.parentId ?? null,
      }, 'document', () => mount(plan.layout));
    } catch (error) {
      // 其他项目的文档可能已在外部删除，标签来不及更新。文档打不开也要能离开整页，回到对话。
      console.warn('[workspaceNavigation] 返回时无法打开原文档，改为只恢复对话：', error);
      if (notifications.errorRevision === revision) {
        notifications.show(resolveCurrentWorkspaceMessage('workspace.sidebar.node.openFailed', {
          documentName: tab?.displayName ?? document.id,
        }), 'error');
      }
    }
  }
  await leaveDocumentRuntimeThen(() => {
    setWorkspaceView(point.scope);
    mount(plan.document ? openChatWorkspaceState(point.layout) : plan.layout);
  });
  return true;
}

function placeConversation(plan: WorkspacePaneNavigationPlan): void {
  const layout = useLayoutStore();
  if (plan.placement === 'right-pane') {
    layout.openConversationInRightPane();
    return;
  }
  layout.openConversationInMainPane({
    secondaryPane: plan.closeSecondaryPane ? 'close-document' : 'preserve-document',
  });
}

export function createWorkspaceNavigation(): WorkspaceNavigationPort {
  const port: WorkspaceNavigationPort = {
    async openWorkspace(scope) {
      const layoutStore = useLayoutStore();
      const current = readRecoveryPoint();
      const returnPoint = useWorkspaceReturnStore().point;
      if (isFullPage(current.layout) && returnPoint && areNavigationScopesEqual(returnPoint.scope, scope)) {
        // 从整页回到同一个工作区，与在工作区里重复进入一样不重置正在看的对话和文件。
        if (await restoreWorkspace(returnPoint, { restoreSidebar: false }) && scope.kind === 'linnya-assistant') {
          layoutStore.setSidebarNav('list');
        }
        return;
      }
      const navigationScope = useNavigationScope();
      const isSameScope = areNavigationScopesEqual(navigationScope.currentScope, scope);
      // 从整页点开的文件还没就绪时界面已切到工作区，但取消打开会退回整页，不能算已经在工作区。
      const isAlreadyInWorkspace = !isFullPage(current.layout);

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
      // 首次打开要加载页面代码和数据，期间原文档仍可编辑，所以先准备好页面，再保存并收起文档。
      const previous = currentDocumentOpenIntent?.previous;
      cancelDocumentOpenIntent();
      const intent = beginDocumentOpenIntent();
      intent.previous = previous;
      // 插件停用或换版后，旧的打开动作不能重新挂回已撤销的页面。
      const stop = watch([useRendererPluginRegistryRevision(), () => enabled.enabledPluginIds], () => {
        if (getApplicationSurface('knowledge-base', enabled.enabledPluginIds) !== surface) intent.controller.abort();
      }, { flush: 'sync' });
      let prepared = false;
      try {
        await surface.contribution.prepare?.(intent.controller.signal);
        prepared = isCurrentDocumentOpenIntent(intent);
      } catch (error) {
        if (!intent.controller.signal.aborted) throw error;
      } finally {
        stop();
        if (!prepared && currentDocumentOpenIntent === intent) currentDocumentOpenIntent = null;
      }
      if (!prepared) return;
      await enterFullPage(() => {
        useProjectKnowledgeBaseModalStore().close();
        useLayoutStore().openBypassView({ type: 'knowledge-base' });
      });
    },

    async openProjectOverview(projectId) {
      await enterFullPage(() => {
        const layoutStore = useLayoutStore();
        useProjectKnowledgeBaseModalStore().close();
        setNavigationScope({ kind: 'project', projectId });
        layoutStore.setSidebarNav('project');
        layoutStore.openBypassView({ type: 'project-overview', projectId });
      });
    },

    async openScheduledTasks({ projectId, scheduledTaskId = null }) {
      await enterFullPage(() => {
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

    async openWorkbench({ returning = false } = {}) {
      await enterFullPage(() => {
        const layoutStore = useLayoutStore();
        useProjectKnowledgeBaseModalStore().close();
        layoutStore.setSidebarNav('list');
        layoutStore.openBypassView({ type: 'workbench', returning });
      });
    },

    async openPluginStore() {
      await enterFullPage(() => {
        const layoutStore = useLayoutStore();
        useProjectKnowledgeBaseModalStore().close();
        layoutStore.setSidebarNav('list');
        layoutStore.openBypassView({ type: 'plugin-store' });
      });
    },

    async returnToWorkspace() {
      const returnPoint = useWorkspaceReturnStore().point;
      if (returnPoint) {
        await restoreWorkspace(returnPoint, { restoreSidebar: true });
        return;
      }
      // 原来的项目已被删除，没有可以恢复的工作区。
      await port.openWorkspace({ kind: 'linnya-assistant' });
      startDraftConversation({ kind: 'linnya-assistant' });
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
      const current = readRecoveryPoint();
      if (isFullPage(current.layout)) {
        const returnPoint = useWorkspaceReturnStore().point;
        // 同一范围内先回到离开前的样子，再把点开的对话换进去；跨范围时由下面的规则关闭原来的文档。
        if (returnPoint && areNavigationScopesEqual(returnPoint.scope, request.scope)
          && !await restoreWorkspace(returnPoint, { restoreSidebar: false })) return;
      }
      const base = readWorkspaceBase(readRecoveryPoint());
      const hasPreviousOpening = currentDocumentOpenIntent?.previous !== undefined;
      const plan = resolveConversationNavigationPlan(
        base.layout,
        areNavigationScopesEqual(base.scope, request.scope),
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
      let loadingIntent: HistoryLoadingIntent | null = null;
      const beginHistoryLoadingIntent = () => {
        loadingIntent = historyLoaderStore.beginConversationLoadingIntent(request.conversationId, {
          initialConversation,
        });
      };

      if (plan.closeSecondaryPane && (layoutStore.state.activeDocument || hasPreviousOpening)) {
        await leaveDocumentRuntimeThen(() => {
          beginHistoryLoadingIntent();
          setWorkspaceView(request.scope);
          placeConversation(plan);
        });
      } else {
        if (currentDocumentOpenIntent) await cancelAndRestoreDocument();
        beginHistoryLoadingIntent();
        setWorkspaceView(request.scope);
        placeConversation(plan);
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
        if (request.decisionCardId) {
          requestDecisionCardJump(request.conversationId, request.decisionCardId);
        } else {
          clearDecisionCardJump();
        }
      }
    },

    async openDraftConversation(scope) {
      clearDecisionCardJump();
      startDraftConversation(scope);
      await port.openWorkspace(scope);
      const layout = useLayoutStore().state;
      // 等待期间又点了别的内容或整页，以后点的为准。
      if (isFullPage(layout) || currentDocumentOpenIntent) return;
      // 与点开历史对话用同一条规则：对话栏原来收起时要展开，否则新对话已经建好却看不见。
      placeConversation(resolveConversationNavigationPlan(layout, true, readWorkspaceStageAvailableWidth()));
    },

    async openDocument(request) {
      await openWorkspaceDocument(request, 'document');
    },
  };
  return port;
}

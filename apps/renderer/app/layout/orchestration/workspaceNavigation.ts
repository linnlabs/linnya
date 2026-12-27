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
import {
  confirmNavigationCanLeave,
  hasNavigationLeaveGuards,
} from '@/shared/ports/navigationLeaveGuardPort';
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
import { useInboxModalStore } from '@/domains/inbox';

/** 一次要换掉或离开当前文档的导航。同一时间只有最后一次有效。 */
interface DocumentOpenIntent {
  controller: AbortController;
  restoring?: boolean;
  /** 原文档已经开始关闭时的恢复点。没有值表示原文档还在编辑，取消时什么都不用恢复。 */
  previous?: DocumentRecoveryPoint;
  /** 结果表示目标是否真正打开；被后一次导航接管时为 false。 */
  opening?: Promise<boolean>;
  /** 已被另一次换掉或离开文档的导航接管。 */
  superseded?: boolean;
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

function supersedeDocumentOpenIntent(): DocumentOpenIntent | null {
  const intent = currentDocumentOpenIntent;
  currentDocumentOpenIntent = null;
  if (intent) intent.superseded = true;
  intent?.controller.abort();
  return intent;
}

/** 登记最新的导航。前一次已经关闭原文档时，继承它的恢复点。 */
function beginDocumentOpenIntent(previous = currentDocumentOpenIntent?.previous): DocumentOpenIntent {
  supersedeDocumentOpenIntent();
  const intent: DocumentOpenIntent = { controller: new AbortController(), previous };
  currentDocumentOpenIntent = intent;
  return intent;
}

/** 离开文档区的导航也登记，等待保存或页面准备期间同样会被后一次点击接管。 */
function beginLeavingDocument(): DocumentOpenIntent {
  const previous = currentDocumentOpenIntent?.previous;
  cancelDocumentOpenIntent();
  return beginDocumentOpenIntent(previous);
}

function cancelDocumentOpenIntent(): void {
  const intent = supersedeDocumentOpenIntent();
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

/**
 * 同项目聚焦或打开对话会保留文档区，先取消还没完成的导航。
 * 原文档仍在编辑时立即返回，不等它保存；已经关闭时须等它恢复。
 * 返回 false 表示等待期间又有新的导航，调用方不能继续。
 */
async function keepCurrentDocument(): Promise<boolean> {
  const intent = currentDocumentOpenIntent;
  if (!intent) return true;
  if (!intent.previous) {
    supersedeDocumentOpenIntent();
    return true;
  }
  if (!intent.restoring) intent.controller.abort();
  await intent.opening;
  return !intent.superseded;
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
  useInboxModalStore().close();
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

/**
 * 保存并关闭当前文档。保存期间被后一次导航接管就保留会话：
 * 后来的导航可能不离开这份文档，停用后再不切走会留下无法保存的编辑器。
 */
async function closeCurrentDocument(intent: DocumentOpenIntent, action: () => void): Promise<void> {
  await saveDeactivateThen(action, {
    signal: intent.controller.signal,
    confirmLeave: () => {
      if (!isCurrentDocumentOpenIntent(intent)) return false;
      intent.previous = readRecoveryPoint();
      return true;
    },
  });
}

/** 执行一次换掉或离开文档的导航；没有完成且仍是最后一次时，恢复已经关闭的原文档。 */
function runDocumentNavigation(
  intent: DocumentOpenIntent,
  navigate: () => Promise<boolean>,
): Promise<boolean> {
  const run = async () => {
    let committed = false;
    try {
      committed = await navigate();
    } catch (error) {
      if (!intent.controller.signal.aborted) throw error;
    } finally {
      await finishDocumentNavigation(intent, committed);
    }
    return committed;
  };
  intent.opening = run();
  return intent.opening;
}

async function finishDocumentNavigation(intent: DocumentOpenIntent, committed: boolean): Promise<void> {
  // 后续点击已接管时，旧请求既不能回滚布局，也不能解除新目标的输入锁。
  if (currentDocumentOpenIntent !== intent) return;
  const layout = useLayoutStore();
  try {
    if (!committed && intent.previous) {
      intent.restoring = true;
      intent.controller = new AbortController();
      layout.setDocumentOpening(true);
      await restorePreviousDocument(intent, intent.previous);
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
      if (intent.previous) layout.setDocumentOpening(false);
    }
  }
}

/** 保存并收起文档后执行 action。返回 false 表示等待期间已有后一次导航，action 没有执行。 */
async function closeDocumentThen(intent: DocumentOpenIntent, action: () => void): Promise<boolean> {
  let left = false;
  await closeCurrentDocument(intent, () => {
    if (!isCurrentDocumentOpenIntent(intent)) return;
    // 从这里起界面已属于新位置，之后的导航不能再退回原文档。
    currentDocumentOpenIntent = null;
    action();
    left = true;
  });
  return left;
}

function leaveDocumentRuntimeThen(action: () => void): Promise<boolean> {
  const intent = beginLeavingDocument();
  return runDocumentNavigation(intent, () => closeDocumentThen(intent, action));
}

/** 进入整页：先记下工作区原样，再保存并收起文档。整页之间切换时保留最初的返回点。 */
function rememberWorkspaceThen(enter: () => void): () => void {
  const { layout, scope } = readRecoveryPoint();
  return () => {
    if (!isFullPage(layout)) useWorkspaceReturnStore().remember({ layout, scope });
    // 从工作台点进概览、定时任务仍可返回工作台；从别处主动去另一个整页，说明工作台那一趟已经结束。
    if (layout.scene.kind !== 'workbench') useWorkbenchReturnStore().clear();
    enter();
  };
}

function enterFullPage(enter: () => void): Promise<boolean> {
  return leaveDocumentRuntimeThen(rememberWorkspaceThen(enter));
}

async function saveCurrentSessionBeforeReplacingSurface(
  intent: DocumentOpenIntent,
  nextSession: { documentId: string; type: string } | null
): Promise<void> {
  const activeSession = getActiveFileSession();
  if (!activeSession) return;
  // 前一次导航已经开始关闭这份文档时不能复用它，排到关闭之后重新载入。
  if (
    !intent.previous
    && nextSession
    && activeSession.documentId === nextSession.documentId
    && activeSession.type === nextSession.type
  ) {
    return;
  }

  // 旧文档 surface 仍挂载时先完成保存和 deactivate。
  // 如果先切 layoutStore.activeDocument，MarkdownEditorPage 会被卸载，
  // 随后的 view-switch 保存就拿不到 editor runtime。
  await closeCurrentDocument(intent, () => {});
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
  const base = readWorkspaceBase(readRecoveryPoint());
  const intent = beginDocumentOpenIntent();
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

  return runDocumentNavigation(intent, async () => {
    await saveCurrentSessionBeforeReplacingSurface(intent, target ? null : session);
    if (!isCurrentDocumentOpenIntent(intent)) return false;
    // 原来没有会话时不经过关闭，从换画面起也要能恢复。
    intent.previous ??= readRecoveryPoint();
    layout.setDocumentOpening(true);
    setWorkspaceView(scope);
    if (!target && session && isFileSessionOpen(document.id, session.type)) {
      mount();
    } else {
      await loadDocumentSurface(intent, document, documentType, session, loadRequest, mount);
    }
    if (!isCurrentDocumentOpenIntent(intent)) return false;
    if (!target && !restoreLayout && plan.closeSecondaryPane) useAssistantStore().clearActiveConversation();
    return true;
  });
}

/**
 * 把工作区恢复成进入整页前的样子。文档走正式打开流程重新载入，不能只把布局翻回来：
 * 会话在进入整页时已经停用，没有会话的编辑器收下的输入无法保存。
 * 返回 false 表示等待期间用户已经去了别处，调用方不能继续后面的导航。
 */
async function restoreWorkspace(
  point: WorkspaceReturnPoint,
  options: { readonly restoreSidebar: boolean; readonly onEnter?: () => void },
): Promise<boolean> {
  const layout = useLayoutStore();
  const plan = readWorkspaceReturnPlan(point);
  const mount = (state: LayoutState) => {
    layout.restoreDocumentLayout(state);
    if (options.restoreSidebar) layout.setSidebarNav(point.layout.sidebarNav);
    options.onEnter?.();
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
  return leaveDocumentRuntimeThen(() => {
    setWorkspaceView(point.scope);
    mount(plan.document ? openChatWorkspaceState(point.layout) : plan.layout);
  });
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

/**
 * 正在进行的导航何时落定；没有时返回 null。
 * 失败由发起它的入口提示，这里只关心它不再改界面。
 */
export function pendingNavigationSettled(): Promise<void> | null {
  if (!currentDocumentOpenIntent) return null;
  return (async () => {
    // 等待期间又被接管时，继续等最后那一次。
    while (currentDocumentOpenIntent?.opening) await Promise.allSettled([currentDocumentOpenIntent.opening]);
  })();
}

/**
 * 进入工作区（内部实现，不含离开拦截）。
 */
async function enterWorkspaceInternal(
  scope: WorkspaceNavigationScope,
  onEnter?: () => void,
): Promise<boolean> {
  const layoutStore = useLayoutStore();
  const current = readRecoveryPoint();
  const returnPoint = useWorkspaceReturnStore().point;
  if (isFullPage(current.layout) && returnPoint && areNavigationScopesEqual(returnPoint.scope, scope)) {
    // 从整页回到同一个工作区，与在工作区里重复进入一样不重置正在看的对话和文件。
    if (!await restoreWorkspace(returnPoint, { restoreSidebar: false, onEnter })) return false;
    if (scope.kind === 'linnya-assistant') layoutStore.setSidebarNav('list');
    return true;
  }
  const isSameScope = areNavigationScopesEqual(useNavigationScope().currentScope, scope);
  // 从整页点开的文件还没就绪时界面已切到工作区，但取消打开会退回整页，不能算已经在工作区。
  const isAlreadyInWorkspace = !isFullPage(current.layout);

  if (isSameScope && isAlreadyInWorkspace) {
    if (!await keepCurrentDocument()) return false;
    // 中文说明：重复进入当前工作区只是聚焦项目壳，不能重置正在查看的对话或文件。
    setWorkspaceView(scope);
    if (scope.kind === 'linnya-assistant') {
      layoutStore.setSidebarNav('list');
    }
    onEnter?.();
    return true;
  }

  return leaveDocumentRuntimeThen(() => {
    setWorkspaceView(scope);
    layoutStore.openChatWorkspace();
    if (scope.kind === 'linnya-assistant') {
      layoutStore.setSidebarNav('list');
    }
    onEnter?.();
  });
}

/** 没有离开拦截器时同步进入导航，不引入额外微任务；同步异常仍转成 rejected Promise。 */
function runWithLeaveGuard(navigate: () => Promise<boolean>): Promise<boolean> {
  if (!hasNavigationLeaveGuards()) {
    try {
      return navigate();
    } catch (error: unknown) {
      return Promise.reject(error);
    }
  }
  return confirmNavigationCanLeave().then(allowed => (allowed ? navigate() : false));
}

/**
 * 进入工作区。返回 false 表示用户取消离开，或等待期间用户已经去了别处，调用方不能再开草稿或改侧栏。
 * onEnter 与切换画面在同一步执行：从整页返回要等文档重新载入，换对话放到载入之后会先闪出旧对话。
 */
export function enterWorkspace(
  scope: WorkspaceNavigationScope,
  onEnter?: () => void,
): Promise<boolean> {
  return runWithLeaveGuard(() => enterWorkspaceInternal(scope, onEnter));
}

export function createWorkspaceNavigation(): WorkspaceNavigationPort {
  const port: WorkspaceNavigationPort = {
    openWorkspace: scope => enterWorkspace(scope),

    openEmptyProjectFiles(projectId) {
      return runWithLeaveGuard(() => leaveDocumentRuntimeThen(() => {
        setWorkspaceView({ kind: 'project', projectId });
        useLayoutStore().openEmptyFilesWorkspace();
      }));
    },

    openKnowledgeBase() {
      return runWithLeaveGuard(() => {
        const enabled = useEnabledPluginsStore();
        const surface = getApplicationSurface('knowledge-base', enabled.enabledPluginIds);
        if (!surface) return Promise.reject(new Error('知识库插件当前不可用'));
        // 首次打开要加载页面代码和数据，期间原文档仍可编辑，所以先准备好页面，再保存并收起文档。
        const intent = beginLeavingDocument();
        // 插件停用或换版后，旧的打开动作不能重新挂回已撤销的页面。
        const stop = watch([useRendererPluginRegistryRevision(), () => enabled.enabledPluginIds], () => {
          if (getApplicationSurface('knowledge-base', enabled.enabledPluginIds) !== surface) intent.controller.abort();
        }, { flush: 'sync' });
        return runDocumentNavigation(intent, async () => {
          try {
            await surface.contribution.prepare?.(intent.controller.signal);
          } finally {
            stop();
          }
          if (!isCurrentDocumentOpenIntent(intent)) return false;
          return closeDocumentThen(intent, rememberWorkspaceThen(() => {
            useProjectKnowledgeBaseModalStore().close();
            useInboxModalStore().close();
            useLayoutStore().openBypassView({ type: 'knowledge-base' });
          }));
        });
      });
    },

    openProjectOverview(projectId) {
      return runWithLeaveGuard(() => enterFullPage(() => {
        const layoutStore = useLayoutStore();
        useProjectKnowledgeBaseModalStore().close();
        useInboxModalStore().close();
        setNavigationScope({ kind: 'project', projectId });
        layoutStore.setSidebarNav('project');
        layoutStore.openBypassView({ type: 'project-overview', projectId });
      }));
    },

    openScheduledTasks({ projectId, scheduledTaskId = null }) {
      return runWithLeaveGuard(() => enterFullPage(() => {
        const layoutStore = useLayoutStore();
        useProjectKnowledgeBaseModalStore().close();
        useInboxModalStore().close();
        if (projectId) {
          setNavigationScope({ kind: 'project', projectId });
          layoutStore.setSidebarNav('project');
        } else {
          layoutStore.setSidebarNav('list');
        }
        layoutStore.openBypassView({ type: 'scheduled-tasks', projectId, scheduledTaskId });
      }));
    },

    openCustomAgents(request = {}) {
      return runWithLeaveGuard(() => {
        const projectId = request.projectId ?? null;
        const agentId = request.agentId ?? null;
        return enterFullPage(() => {
          const layoutStore = useLayoutStore();
          useProjectKnowledgeBaseModalStore().close();
          if (projectId) {
            setNavigationScope({ kind: 'project', projectId });
            layoutStore.setSidebarNav('project');
          } else {
            layoutStore.setSidebarNav('list');
          }
          layoutStore.openBypassView({ type: 'custom-agents', projectId, agentId });
        });
      });
    },

    openWorkbench({ returning = false } = {}) {
      return runWithLeaveGuard(() => enterFullPage(() => {
        const layoutStore = useLayoutStore();
        useProjectKnowledgeBaseModalStore().close();
        layoutStore.setSidebarNav('list');
        layoutStore.openBypassView({ type: 'workbench', returning });
      }));
    },

    openPluginStore() {
      return runWithLeaveGuard(() => enterFullPage(() => {
        const layoutStore = useLayoutStore();
        useProjectKnowledgeBaseModalStore().close();
        useInboxModalStore().close();
        layoutStore.setSidebarNav('list');
        layoutStore.openBypassView({ type: 'plugin-store' });
      }));
    },

    returnToWorkspace() {
      return runWithLeaveGuard(() => {
        const returnPoint = useWorkspaceReturnStore().point;
        if (returnPoint) return restoreWorkspace(returnPoint, { restoreSidebar: true });
        // 原来的项目已被删除，没有可以恢复的工作区。
        const scope = { kind: 'linnya-assistant' } as const;
        return enterWorkspaceInternal(scope, () => startDraftConversation(scope));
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

      // 关闭文件不是去别处：保存期间改点本项目的对话，文件仍要关掉，所以不登记为可接管的导航。
      await saveDeactivateThen(() => {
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
      return port.openDocumentTarget({ ...request, type: documentType.activeDocumentType });
    },

    openDocumentTarget(request) {
      return runWithLeaveGuard(() => openWorkspaceDocument(request, 'target'));
    },

    openConversation(request) {
      return runWithLeaveGuard(async () => {
        const layoutStore = useLayoutStore();
        const navigationScope = useNavigationScope();
        const historyLoaderStore = useHistoryLoader();
        const current = readRecoveryPoint();
        if (isFullPage(current.layout)) {
          const returnPoint = useWorkspaceReturnStore().point;
          // 同一范围内先回到离开前的样子，再把点开的对话换进去；跨范围时由下面的规则关闭原来的文档。
          if (returnPoint && areNavigationScopesEqual(returnPoint.scope, request.scope)
            && !await restoreWorkspace(returnPoint, { restoreSidebar: false })) return false;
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
          const left = await leaveDocumentRuntimeThen(() => {
            beginHistoryLoadingIntent();
            setWorkspaceView(request.scope);
            placeConversation(plan);
          });
          if (!left) return false;
        } else {
          if (!await keepCurrentDocument()) return false;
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
        // 读取失败时对话区仍停在这条对话并显示错误，只有被后来的对话或草稿换掉才算没有到达。
        return loadResult.status !== 'stale';
      });
    },

    async openDraftConversation(scope) {
      if (!await enterWorkspace(scope, () => {
        // 定位请求属于即将被草稿换掉的对话；导航没有到达时原对话还在，不能提前清掉。
        clearDecisionCardJump();
        startDraftConversation(scope);
      })) return false;
      // 与点开历史对话用同一条规则：对话栏原来收起时要展开，否则新对话已经建好却看不见。
      placeConversation(resolveConversationNavigationPlan(
        useLayoutStore().state, true, readWorkspaceStageAvailableWidth(),
      ));
      return true;
    },

    openDocument(request) {
      return runWithLeaveGuard(() => openWorkspaceDocument(request, 'document'));
    },
  };
  return port;
}

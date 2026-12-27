// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope, nextTick } from 'vue';
import { useFileStore } from '@/app/active-document';
import { useNavigationScope } from '@/app/navigation';
import { useNotificationStore } from '@/app/notification';
import { useDecisionCardStore } from '@/domains/conversation/features/decision-cards/store/decisionCardStore';
import {
  deactivateFileSession, getActiveFileSession, registerFileTypeHandler, requestSave,
  type FileSessionDescriptor,
} from '@/domains/workspace/services/file-manager';
import { registerWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { useLayoutStore } from '../store/layoutStore';
import { useWorkspaceReturnStore } from '../store/workspaceReturnStore';
import { cycleDocumentTab, installDocumentTabsSync, removeDeletedDocumentTabs } from './documentTabs';
import { readWorkspaceReturnPlan } from './readWorkspaceReturnPlan';
import { createWorkspaceNavigation } from './workspaceNavigation';

const mocks = vi.hoisted(() => ({
  pluginEnabled: true,
  loadConversation: vi.fn(),
  startDraft: vi.fn(),
  prepareKnowledge: vi.fn<(signal: AbortSignal) => Promise<void>>(),
}));
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: { 'read-document': vi.fn() } }));
vi.mock('@/shared/ports/documentSurfaceRuntimePort', () => ({
  getDocumentSurfaceRuntimePort: () => ({ waitForSurfaceReady: async () => undefined }),
}));
vi.mock('@/domains/workspace/services/file-manager/handlers/markdown', () => ({ markdownHandler: {} }));
vi.mock('@/app/plugins/registry', async () => {
  const { ref } = await import('vue');
  const surface = { contribution: { prepare: mocks.prepareKnowledge } };
  const revision = ref(0);
  return {
  getApplicationSurface: () => surface,
  useRendererPluginRegistryRevision: () => revision,
  getDocumentTypeByActiveType: (type: string) => ({
    pluginId: type, activeDocumentType: type, fileSessionType: type,
  }),
  };
});
vi.mock('@/app/plugins/enabledPluginsStore', () => ({
  useEnabledPluginsStore: () => ({ isPluginEnabled: () => mocks.pluginEnabled }),
}));
vi.mock('@/domains/conversation/history/loader', () => ({
  useHistoryLoader: () => ({
    beginConversationLoadingIntent: vi.fn(), loadConversation: mocks.loadConversation,
  }),
}));
vi.mock('@/domains/conversation/store/assistantStore', () => ({
  useAssistantStore: () => ({ clearActiveConversation: vi.fn() }),
}));
vi.mock('@/domains/conversation/services/orchestration/startDraftConversation', () => ({
  startDraftConversation: mocks.startDraft,
}));
vi.mock('@/domains/workspace/tree', () => ({ useWorkspaceTree: vi.fn() }));
vi.mock('@/domains/workspace/features/project-overview/store/projectKnowledgeBaseModalStore', () => ({
  useProjectKnowledgeBaseModalStore: () => ({ close: vi.fn() }),
}));

const open = vi.fn<(session: FileSessionDescriptor) => Promise<void>>();
const save = vi.fn(async () => true);
const navigation = createWorkspaceNavigation();
const project = { kind: 'project', projectId: 'project' } as const;
const plan = { projectId: 'project', documentId: 'plan', type: 'editor', displayName: '计划' };
const layout = () => useLayoutStore().state;
let watchers: ReturnType<typeof effectScope>;

/** 主栏是文档、右侧是对话；窗口足够放下两栏。 */
async function openPlanInMainPane(): Promise<void> {
  await navigation.openDocument(plan);
  if (layout().layoutMode === 'chat-centric') navigation.toggleWorkspacePanePlacement();
  await nextTick();
}

beforeEach(() => {
  vi.resetAllMocks();
  save.mockResolvedValue(true);
  mocks.loadConversation.mockResolvedValue({ status: 'committed' });
  mocks.pluginEnabled = true;
  setActivePinia(createPinia());
  registerWorkspaceNavigationPort(navigation);
  useFileStore().setAutoSaveInterval(0);
  useLayoutStore().setWorkspaceStageWidth(1400);
  useNavigationScope().enterProject('project');
  registerFileTypeHandler({ type: 'editor', open, save });
  watchers = effectScope();
  watchers.run(installDocumentTabsSync);
});

afterEach(async () => {
  watchers.stop();
  await deactivateFileSession();
});

it('进入整页后没有打开的文档；返回时恢复两栏并重新载入，输入仍能保存', async () => {
  await openPlanInMainPane();
  useLayoutStore().setSidebarNav('project');
  const before = layout();

  await navigation.openPluginStore();
  expect(layout()).toMatchObject({ scene: { kind: 'plugin-store' }, activeDocument: null, sidebarNav: 'list' });
  expect(getActiveFileSession()).toBeNull();
  navigation.toggleWorkspacePanePlacement();
  expect(layout().scene.kind).toBe('plugin-store');

  await navigation.returnToWorkspace();
  expect(layout()).toEqual(before);
  expect(getActiveFileSession()?.documentId).toBe('plan');
  save.mockClear();
  expect(await requestSave('manual')).toBe(true);
  expect(save).toHaveBeenCalledOnce();
});

it('知识库准备期间文档仍可编辑和保存；准备失败留在原处，准备完成才收起文档', async () => {
  await openPlanInMainPane();
  const before = layout();
  let finish: (() => void) | undefined;
  let fail: ((error: Error) => void) | undefined;
  mocks.prepareKnowledge.mockImplementation(() => new Promise<void>((resolve, reject) => {
    finish = resolve; fail = reject;
  }));

  const failed = navigation.openKnowledgeBase();
  expect(getActiveFileSession()?.documentId).toBe('plan');
  fail?.(new Error('加载失败'));
  await expect(failed).rejects.toThrow('加载失败');
  expect(layout()).toEqual(before);
  expect(getActiveFileSession()?.documentId).toBe('plan');

  const opened = navigation.openKnowledgeBase();
  save.mockClear();
  expect(await requestSave('manual')).toBe(true);
  expect(save).toHaveBeenCalledOnce();
  finish?.();
  await opened;
  expect(layout()).toMatchObject({ scene: { kind: 'knowledge-base' }, activeDocument: null });
  expect(getActiveFileSession()).toBeNull();
  await navigation.returnToWorkspace();
  expect(layout()).toEqual(before);
});

it('整页之间切换保留最初的返回点，并恢复离开时的项目', async () => {
  await openPlanInMainPane();
  await navigation.openProjectOverview('other');
  await navigation.openPluginStore();
  expect(useNavigationScope().currentProjectId).toBe('other');

  await navigation.returnToWorkspace();
  expect(useNavigationScope().currentProjectId).toBe('project');
  expect(getActiveFileSession()?.documentId).toBe('plan');
});

it('只有对话时，返回后仍只有对话', async () => {
  await navigation.openProjectOverview('project');
  await navigation.returnToWorkspace();
  expect(layout()).toMatchObject({ scene: { kind: 'workspace' }, layoutMode: 'chat-centric', activeDocument: null });
  expect(getActiveFileSession()).toBeNull();
});

it('整页里点开同项目的文件，放回原来的主栏，收起的右栏仍然收起', async () => {
  await openPlanInMainPane();
  navigation.toggleWorkspaceRightPaneVisibility();
  await navigation.openProjectOverview('project');

  await navigation.openDocument({ ...plan, documentId: 'report' });
  expect(layout()).toMatchObject({
    scene: { kind: 'workspace' }, layoutMode: 'editor-centric',
    activeDocument: { id: 'report' }, conversationPane: { visible: false },
  });
  expect(getActiveFileSession()?.documentId).toBe('report');
});

it('整页里点开同项目的对话，原文档连同会话一起回来', async () => {
  await openPlanInMainPane();
  await navigation.openProjectOverview('project');

  await navigation.openConversation({ conversationId: 'chat', scope: project });
  expect(layout()).toMatchObject({
    scene: { kind: 'workspace' }, layoutMode: 'editor-centric',
    activeDocument: { id: 'plan' }, conversationPane: { visible: true },
  });
  expect(getActiveFileSession()?.documentId).toBe('plan');
});

it('整页里点开别的项目的对话，不带回原项目的文档', async () => {
  await openPlanInMainPane();
  await navigation.openProjectOverview('other');

  await navigation.openConversation({ conversationId: 'chat', scope: { kind: 'project', projectId: 'other' } });
  expect(layout()).toMatchObject({ layoutMode: 'chat-centric', activeDocument: null });
  expect(getActiveFileSession()).toBeNull();
  expect(useNavigationScope().currentProjectId).toBe('other');
});

it('打开对话带 decisionCardId 时仅在提交后转交定位请求，无卡号或新建草稿时清空旧请求', async () => {
  const decisionStore = useDecisionCardStore();

  mocks.loadConversation.mockResolvedValueOnce({ status: 'stale', conversationId: 'chat' });
  await navigation.openConversation({ conversationId: 'chat', scope: project, decisionCardId: 'dec_stale' });
  expect(decisionStore.pendingJump).toBeNull();

  await navigation.openConversation({ conversationId: 'chat', scope: project, decisionCardId: 'dec_42' });
  expect(decisionStore.pendingJump).toMatchObject({ conversationId: 'chat', decisionCardId: 'dec_42' });
  const firstRequestId = decisionStore.pendingJump!.requestId;

  // 同一对话同一张卡再次打开会生成新 requestId，保证已打开对话再点通知也能重新定位。
  await navigation.openConversation({ conversationId: 'chat', scope: project, decisionCardId: 'dec_42' });
  expect(decisionStore.pendingJump?.requestId).toBeGreaterThan(firstRequestId);

  // 打开不带卡号的对话会清掉待定位请求。
  await navigation.openConversation({ conversationId: 'chat', scope: project });
  expect(decisionStore.pendingJump).toBeNull();

  await navigation.openConversation({ conversationId: 'chat', scope: project, decisionCardId: 'dec_99' });
  expect(decisionStore.pendingJump?.decisionCardId).toBe('dec_99');
  await navigation.openDraftConversation(project);
  expect(decisionStore.pendingJump).toBeNull();
});

it('对话栏收起时新建对话，工作区和整页里都会把它展开', async () => {
  await openPlanInMainPane();
  navigation.toggleWorkspaceRightPaneVisibility();
  await navigation.openDraftConversation(project);
  expect(layout()).toMatchObject({ activeDocument: { id: 'plan' }, conversationPane: { visible: true } });

  navigation.toggleWorkspaceRightPaneVisibility();
  await navigation.openProjectOverview('project');
  await navigation.openDraftConversation(project);
  expect(layout()).toMatchObject({
    scene: { kind: 'workspace' }, activeDocument: { id: 'plan' }, conversationPane: { visible: true },
  });
  expect(getActiveFileSession()?.documentId).toBe('plan');
});

it('点开对话后立即改点文件，以后点的文件为准', async () => {
  await openPlanInMainPane();
  await navigation.openProjectOverview('project');

  const conversation = navigation.openConversation({ conversationId: 'chat', scope: project });
  const selected = navigation.openDocument({ ...plan, documentId: 'report' });
  await Promise.all([conversation, selected]);
  expect(layout().activeDocument?.id).toBe('report');
  expect(getActiveFileSession()?.documentId).toBe('report');
  expect(mocks.loadConversation).not.toHaveBeenCalled();
});

it('停留在整页期间原文档被删除或插件停用，只返回对话', async () => {
  await openPlanInMainPane();
  await navigation.openProjectOverview('project');
  const point = useWorkspaceReturnStore().point!;
  expect(readWorkspaceReturnPlan(point)).toMatchObject({ mainPane: 'document', tab: { displayName: '计划' } });

  mocks.pluginEnabled = false;
  expect(readWorkspaceReturnPlan(point).mainPane).toBe('conversation');
  mocks.pluginEnabled = true;
  removeDeletedDocumentTabs('project', new Set(['plan']), false);
  expect(readWorkspaceReturnPlan(point).mainPane).toBe('conversation');

  open.mockClear();
  await navigation.returnToWorkspace();
  expect(open).not.toHaveBeenCalled();
  expect(layout()).toMatchObject({ scene: { kind: 'workspace' }, layoutMode: 'chat-centric', activeDocument: null });
});

it('原文档读取失败时提示并回到对话，不停在整页', async () => {
  await openPlanInMainPane();
  await navigation.openProjectOverview('project');
  open.mockRejectedValueOnce(new Error('missing'));

  await navigation.returnToWorkspace();
  expect(layout()).toMatchObject({ scene: { kind: 'workspace' }, activeDocument: null });
  expect(getActiveFileSession()).toBeNull();
  expect(useNotificationStore().visible).toMatchObject([{ type: 'error' }]);
});

it('文件还没打开完就进入整页，返回到上一个成功打开的文件', async () => {
  await openPlanInMainPane();
  open.mockImplementationOnce(async ({ openSignal }) => {
    await new Promise<void>(finish => openSignal?.addEventListener('abort', () => finish(), { once: true }));
  });
  const pending = navigation.openDocument({ ...plan, documentId: 'slow' });
  await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2));
  await navigation.openProjectOverview('project');
  await pending;
  expect(layout()).toMatchObject({ scene: { kind: 'project-overview' }, activeDocument: null });

  await navigation.returnToWorkspace();
  expect(layout().activeDocument?.id).toBe('plan');
  expect(getActiveFileSession()?.documentId).toBe('plan');
});

it('重新进入同一项目等同返回；原项目已删除时回到无项目的新对话', async () => {
  await openPlanInMainPane();
  await navigation.openPluginStore();
  await navigation.openWorkspace(project);
  expect(getActiveFileSession()?.documentId).toBe('plan');

  await navigation.openProjectOverview('other');
  useWorkspaceReturnStore().forgetProject('project');
  await navigation.returnToWorkspace();
  expect(useNavigationScope().currentScope.kind).toBe('linnya-assistant');
  expect(layout()).toMatchObject({ scene: { kind: 'workspace' }, activeDocument: null });
  expect(mocks.startDraft).toHaveBeenCalledWith({ kind: 'linnya-assistant' });
});

it('整页上切换标签先到最近用过的文件', async () => {
  await openPlanInMainPane();
  await navigation.openDocument({ ...plan, documentId: 'report' });
  await nextTick();
  await navigation.openProjectOverview('project');
  await cycleDocumentTab('project', 1);
  expect(layout().activeDocument?.id).toBe('report');
});

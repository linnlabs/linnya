// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { createApp, defineComponent, effectScope, h, nextTick } from 'vue';
import { useFileStore } from '@/app/active-document';
import { useNavigationScope } from '@/app/navigation';
import type { ConversationListItem } from '@/domains/conversation/history/services/historyApiService';
import { useSidebarChatList } from '@/domains/conversation/ui/sidebarChatList/useSidebarChatList';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store/WorkspaceProjectsStore';
import { useWorkspaceSelectionStore } from '@/domains/workspace/store/WorkspaceSelectionStore';
import {
  deactivateFileSession, getActiveFileSession, registerFileTypeHandler, requestSave,
  type FileSaveContext, type FileSessionDescriptor,
} from '@/domains/workspace/services/file-manager';
import { registerWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { useStartupNavigationScope } from '../composables/useStartupNavigationScope';
import { useLayoutStore } from '../store/layoutStore';
import { useSidebarConversationHistoryRevealStore } from '../store/sidebarConversationHistoryRevealStore';
import { useWorkspaceReturnStore } from '../store/workspaceReturnStore';
import { installDocumentTabsSync } from './documentTabs';
import { deleteProjectFromSidebar } from './projectDeletion';
import { revealSidebarConversationHistory } from './revealSidebarConversationHistory';
import { createWorkspaceDocumentExport } from './workspaceDocumentExport';
import { createWorkspaceNavigation } from './workspaceNavigation';
import { openWorkspacePage } from './workspaceNodeRemoval';

const mocks = vi.hoisted(() => ({
  assistant: {
    activeConversationId: 'chat-old' as string | null,
    setSelectedConversation: vi.fn(),
    clearActiveConversation: vi.fn(),
    clearError: vi.fn(),
  },
  loadConversation: vi.fn(),
  surfaceReady: vi.fn<() => Promise<void>>(),
  loadProjectCatalog: vi.fn<() => Promise<void>>(),
  createDocument: vi.fn(async () => 'exported'),
  readyEditor: vi.fn(),
  importMarkdown: vi.fn<() => Promise<{ docJson: object }>>(),
  projects: [{ id: 'P' }, { id: 'Q' }],
}));
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: { 'read-document': vi.fn() } }));
vi.mock('@/shared/ipc/projectGateway', () => ({
  projectGateway: { delete: async () => ({ success: true }) },
}));
vi.mock('@/domains/workspace/features/project-catalog', () => ({
  refreshProjectCatalog: async () => undefined,
  loadProjectCatalog: mocks.loadProjectCatalog,
}));
vi.mock('@/shared/ports/documentSurfaceRuntimePort', () => ({
  getDocumentSurfaceRuntimePort: () => ({ waitForSurfaceReady: mocks.surfaceReady }),
}));
vi.mock('@/shared/ports/markdownDocumentEditorRuntimePort', () => ({
  getMarkdownDocumentEditorRuntimePort: () => ({ getReadyEditor: mocks.readyEditor }),
}));
vi.mock('@/domains/workspace/services/file-manager/handlers/markdown', () => ({ markdownHandler: {} }));
vi.mock('@/domains/editor/services/markdownConversion', () => ({ importMarkdownToDocJson: mocks.importMarkdown }));
vi.mock('@/app/plugins/registry', () => {
  const type = { pluginId: 'editor', activeDocumentType: 'editor', fileSessionType: 'editor' };
  return {
    getDocumentTypeByActiveType: () => type,
    resolveDocumentTypeByNodeType: () => ({ state: 'enabled', documentType: type }),
  };
});
vi.mock('@/app/plugins/enabledPluginsStore', () => ({
  useEnabledPluginsStore: () => ({ isPluginEnabled: () => true }),
}));
vi.mock('@/domains/conversation/store/assistantStore', () => ({ useAssistantStore: () => mocks.assistant }));
vi.mock('@/domains/conversation/history/loader', () => ({
  useHistoryLoader: () => ({
    beginConversationLoadingIntent: vi.fn(),
    loadConversation: mocks.loadConversation,
    leaveLoadingConversation: vi.fn(),
  }),
}));
vi.mock('@/domains/conversation/history/list', () => ({
  useHistoryList: () => ({
    getConversationsByScope: () => [], isLoadingByScope: () => false, errorByScope: () => null,
    hasLoadedScope: () => true, loadScopeList: async () => undefined,
  }),
}));
vi.mock('@/domains/conversation/features/conversation-title', () => ({ useConversationTitleFeature: () => ({}) }));
vi.mock('@/domains/conversation/features/conversation-activity', () => ({ useConversationRunStatus: () => ({}) }));
vi.mock('@/domains/workspace/tree', () => ({
  useWorkspaceTree: () => ({
    loadedProjectId: null, clearTree: vi.fn(), findNodeById: () => null, createDocument: mocks.createDocument,
  }),
}));
vi.mock('@/domains/workspace/features/project-overview/store/projectKnowledgeBaseModalStore', () => ({
  useProjectKnowledgeBaseModalStore: () => ({ close: vi.fn() }),
}));

const assistantScope = { kind: 'linnya-assistant' } as const;
const P = { kind: 'project', projectId: 'P' } as const;
const Q = { kind: 'project', projectId: 'Q' } as const;
const plan = { projectId: 'P', documentId: 'plan', type: 'editor', displayName: '计划' };
const report = { ...plan, documentId: 'report' };
const startupProject = {
  id: 'P', name: 'P', description: null, icon: null, systemRole: null, canDelete: true, createdAt: 1, updatedAt: 1,
};
const open = vi.fn<(session: FileSessionDescriptor) => Promise<void>>();
const close = vi.fn<() => Promise<void>>();
const save = vi.fn<(context: FileSaveContext) => Promise<boolean>>();
const navigation = createWorkspaceNavigation();
const layout = () => useLayoutStore().state;
let watchers: ReturnType<typeof effectScope>;
let disposers: Array<() => void>;

/** 让计划的下一次保存停住，返回放行函数。 */
function holdSave(): () => void {
  let finish: () => void = () => undefined;
  useFileStore().setDirty(true);
  save.mockImplementationOnce(() => new Promise<boolean>(resolve => {
    finish = () => {
      useFileStore().setDirty(false);
      resolve(true);
    };
  }));
  return () => finish();
}

/** 用户的下一次点击总在已排好的异步步骤之后。 */
function nextClick(): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve); });
}

/** 编辑器随文档区常驻，换了文档仍是同一个实例。 */
function prepareExport() {
  const setContent = vi.fn();
  mocks.readyEditor.mockReturnValue({
    schema: { nodeFromJSON: () => ({ check: () => undefined }) }, commands: { setContent },
  });
  return setContent;
}

function mountHost(setup: () => void): void {
  const app = createApp(defineComponent({ setup() { setup(); return () => h('div'); } }));
  app.mount(document.createElement('div'));
  disposers.push(() => app.unmount());
}

beforeEach(async () => {
  vi.resetAllMocks();
  save.mockResolvedValue(true);
  mocks.createDocument.mockResolvedValue('exported');
  mocks.loadConversation.mockResolvedValue({ status: 'committed' });
  localStorage.clear();
  setActivePinia(createPinia());
  registerWorkspaceNavigationPort(navigation);
  useFileStore().setAutoSaveInterval(0);
  useLayoutStore().setWorkspaceStageWidth(1400);
  useNavigationScope().enterProject('P');
  useWorkspaceProjectsStore().projects = [];
  registerFileTypeHandler({ type: 'editor', open, close, save });
  disposers = [];
  watchers = effectScope();
  watchers.run(installDocumentTabsSync);
  await navigation.openDocument(plan);
  await nextTick();
  mocks.assistant.clearActiveConversation.mockClear();
});

afterEach(async () => {
  disposers.forEach(dispose => dispose());
  watchers.stop();
  await deactivateFileSession();
});

it('连点两个文件再点回原文件：排队的保存轮到时不再执行，之后的修改照常保存', async () => {
  const finishSave = holdSave();
  const first = navigation.openDocument(report);
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  const second = navigation.openDocument({ ...plan, documentId: 'notes' });
  const back = navigation.openDocument(plan);
  finishSave();
  const arrived = await Promise.all([first, second, back]);
  expect(save).toHaveBeenCalledOnce();
  expect(arrived).toEqual([false, false, true]);

  useFileStore().setDirty(true);
  await requestSave('manual');
  expect(save.mock.calls.map(([context]) => context.reason)).toEqual(['view-switch', 'manual']);
});

it('连点两个文件停在后一个：原文件离开前仍会保存', async () => {
  const finishSave = holdSave();
  const first = navigation.openDocument(report);
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  const second = navigation.openDocument({ ...plan, documentId: 'notes' });
  // 第一次保存期间又写了内容，后一次离开必须把它存下来。
  finishSave();
  useFileStore().setDirty(true);
  save.mockImplementationOnce(async () => {
    useFileStore().setDirty(false);
    return true;
  });
  await Promise.all([first, second]);
  expect(save).toHaveBeenCalledTimes(2);
  expect(getActiveFileSession()?.documentId).toBe('notes');
});

it('点新对话还没进入就改点文件：原对话不清空，也不留下草稿', async () => {
  let finishClose: () => void = () => undefined;
  close.mockImplementationOnce(() => new Promise<void>(resolve => { finishClose = resolve; }));
  const draft = useNavigationScope().currentDraft;
  const leaving = navigation.openPluginStore();
  await vi.waitFor(() => expect(close).toHaveBeenCalled());
  const conversation = navigation.openDraftConversation(P);
  const selected = navigation.openDocument(report);
  finishClose();
  const arrived = await Promise.all([leaving, conversation, selected]);
  expect(layout().activeDocument?.id).toBe('report');
  expect(mocks.assistant.clearActiveConversation).not.toHaveBeenCalled();
  expect(useNavigationScope().currentDraft).toEqual(draft);
  expect(arrived).toEqual([false, false, true]);
});

it('从整页点新对话：工作区一出现就是空白对话，不等文件载入完才换', async () => {
  await navigation.openPluginStore();
  let finishLoading: () => void = () => undefined;
  mocks.surfaceReady.mockImplementationOnce(() => new Promise<void>(resolve => { finishLoading = resolve; }));
  const conversation = navigation.openDraftConversation(P);
  await vi.waitFor(() => expect(layout().scene.kind).toBe('workspace'));
  expect(mocks.assistant.clearActiveConversation).toHaveBeenCalledOnce();
  finishLoading();
  const arrived = await conversation;
  expect(layout().activeDocument?.id).toBe('plan');
  expect(useNavigationScope().currentDraft?.scope).toEqual(P);
  expect(arrived).toBe(true);
});

it('删除项目时旧文件仍在保存，期间改点另一项目的对话：停在那条对话，不被拉回新草稿', async () => {
  const finishSave = holdSave();
  const saving = requestSave('auto');
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  const deletion = deleteProjectFromSidebar('P');
  await nextClick();
  const selected = navigation.openConversation({ conversationId: 'chat-q', scope: Q });
  finishSave();
  await Promise.all([saving, deletion, selected]);
  expect(useNavigationScope().currentScope).toEqual(Q);
  expect(mocks.loadConversation).toHaveBeenCalledWith('chat-q', expect.anything());
  expect(mocks.assistant.clearActiveConversation).not.toHaveBeenCalled();
  expect(layout().activeDocument).toBeNull();
});

it('删除项目期间改点插件页：留在插件页，范围和返回位置都不再指向已删项目', async () => {
  const finishSave = holdSave();
  const saving = requestSave('auto');
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  const deletion = deleteProjectFromSidebar('P');
  await nextClick();
  const selected = navigation.openPluginStore();
  finishSave();
  await Promise.all([saving, deletion, selected]);
  expect(layout()).toMatchObject({ scene: { kind: 'plugin-store' }, activeDocument: null, sidebarNav: 'list' });
  expect(useNavigationScope().currentScope).toEqual(assistantScope);
  expect(useNavigationScope().currentDraft?.scope).toEqual(assistantScope);
  expect(mocks.assistant.clearActiveConversation).toHaveBeenCalledOnce();
  expect(useWorkspaceReturnStore().point).toBeNull();
});

it('删除项目期间点了它自己的概览：概览已无内容，仍退回无项目的新对话', async () => {
  const finishSave = holdSave();
  const saving = requestSave('auto');
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  const deletion = deleteProjectFromSidebar('P');
  await nextClick();
  const selected = navigation.openProjectOverview('P');
  finishSave();
  await Promise.all([saving, deletion, selected]);
  expect(layout()).toMatchObject({ scene: { kind: 'workspace' }, activeDocument: null, sidebarNav: 'list' });
  expect(useNavigationScope().currentScope).toEqual(assistantScope);
});

it('点“全部历史对话”后改点文件：侧栏不切到对话列表，也不展开旧项目的历史', async () => {
  await navigation.openPluginStore();
  useLayoutStore().setSidebarNav('project');
  useLayoutStore().setSidebarMode('files');
  const reveal = revealSidebarConversationHistory(P);
  const selected = navigation.openDocument(report);
  await Promise.all([reveal, selected]);
  expect(layout()).toMatchObject({ activeDocument: { id: 'report' }, sidebarNav: 'project', sidebarMode: 'files' });
  expect(useSidebarConversationHistoryRevealStore().latestRequest).toBeNull();
});

it('启动进入项目时用户先点了另一项目的对话：不改回启动项目，不新建草稿', async () => {
  await navigation.openProjectOverview('Q');
  useNavigationScope().enterProject('P');
  useWorkspaceProjectsStore().markActiveProject('Q');
  useWorkspaceProjectsStore().projects = [startupProject];
  // 启动项目里的文件还在载入。
  let finishLoading: () => void = () => undefined;
  mocks.surfaceReady.mockImplementationOnce(() => new Promise<void>(resolve => { finishLoading = resolve; }));
  mountHost(useStartupNavigationScope);
  await vi.waitFor(() => expect(mocks.surfaceReady).toHaveBeenCalledTimes(2));
  const selected = navigation.openConversation({ conversationId: 'chat-q', scope: Q });
  finishLoading();
  await selected;
  await nextClick();
  expect(useNavigationScope().currentScope).toEqual(Q);
  expect(useWorkspaceProjectsStore().activeProjectId).toBe('Q');
  expect(mocks.assistant.clearActiveConversation).not.toHaveBeenCalled();
});

it('启动时项目列表还没读完，用户先点了插件商店：留在插件商店', async () => {
  let finishLoading: () => void = () => undefined;
  mocks.loadProjectCatalog.mockImplementationOnce(() => new Promise<void>(resolve => { finishLoading = resolve; }));
  mountHost(useStartupNavigationScope);
  await navigation.openPluginStore();
  useWorkspaceProjectsStore().projects = [startupProject];
  finishLoading();
  await nextClick();
  await nextClick();
  expect(layout().scene.kind).toBe('plugin-store');
  // 返回时仍是离开前的项目和文件。
  await navigation.returnToWorkspace();
  expect(layout()).toMatchObject({ scene: { kind: 'workspace' }, activeDocument: { id: 'plan' } });
});

it('侧栏点了另一项目的对话又改点本项目的对话：只有最后打开的那条通知侧栏展开', async () => {
  const selected = vi.fn();
  function emit(event: 'selected', conversation: ConversationListItem): void;
  function emit(event: 'display-change'): void;
  function emit(_event: string, conversation?: ConversationListItem): void {
    if (conversation) selected(conversation);
  }
  const lists = new Map<string, ReturnType<typeof useSidebarChatList>>();
  for (const scope of [Q, P]) {
    mountHost(() => {
      lists.set(scope.projectId, useSidebarChatList({ scope }, emit));
    });
  }
  const conversation = (id: string, project_id: string): ConversationListItem => ({
    conversation_id: id, title: id, created_at: 1, last_event_at: 1, event_count: 1, user_message_count: 1,
    project_id, is_pinned: false, selected_agent_id: null,
  });
  const finishSave = holdSave();
  const first = lists.get('Q')?.handleSelectConversation(conversation('chat-q', 'Q'));
  await vi.waitFor(() => expect(save).toHaveBeenCalled());
  const second = lists.get('P')?.handleSelectConversation(conversation('chat-p', 'P'));
  finishSave();
  await Promise.all([first, second]);
  expect(selected.mock.calls.map(([item]) => item.conversation_id)).toEqual(['chat-p']);
});

it('打开相邻文件途中改点别的文件：文件树选中不改回先前那个', async () => {
  const finishSave = holdSave();
  const first = openWorkspacePage({ id: 'report', type: 'document', projectId: 'P', parentId: null, name: '报告' });
  await vi.waitFor(() => expect(save).toHaveBeenCalled());
  useWorkspaceSelectionStore().selectSingle('notes');
  const second = navigation.openDocument({ ...plan, documentId: 'notes' });
  finishSave();
  await Promise.all([first, second]);
  expect(useWorkspaceSelectionStore().lastSelectedNodeId).toBe('notes');
});

it('把回答另存为文档，打开途中改点别的文件：回答不写进用户后点的文件', async () => {
  useWorkspaceProjectsStore().markActiveProject('P');
  const setContent = prepareExport();
  mocks.importMarkdown.mockResolvedValue({ docJson: {} });
  const finishSave = holdSave();
  const exporting = createWorkspaceDocumentExport().saveMarkdownAsDocument({ name: '回答', markdown: '正文' });
  await vi.waitFor(() => expect(save).toHaveBeenCalled());
  const selected = navigation.openDocument(report);
  finishSave();
  const [result] = await Promise.all([exporting, selected]);
  expect(setContent).not.toHaveBeenCalled();
  expect(result).toMatchObject({ success: false, documentId: 'exported' });
});

it('把回答另存为文档，转换正文途中改点别的文件：回答不写进用户后点的文件', async () => {
  useWorkspaceProjectsStore().markActiveProject('P');
  const setContent = prepareExport();
  let finishImport: () => void = () => undefined;
  mocks.importMarkdown.mockImplementation(() => new Promise(resolve => {
    finishImport = () => resolve({ docJson: {} });
  }));
  const exporting = createWorkspaceDocumentExport().saveMarkdownAsDocument({ name: '回答', markdown: '正文' });
  await vi.waitFor(() => expect(mocks.importMarkdown).toHaveBeenCalled());
  await navigation.openDocument(report);
  finishImport();
  const result = await exporting;
  expect(setContent).not.toHaveBeenCalled();
  expect(result).toMatchObject({ success: false, documentId: 'exported' });
});

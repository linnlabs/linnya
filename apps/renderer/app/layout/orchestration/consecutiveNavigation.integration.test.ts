// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope, nextTick } from 'vue';
import { useFileStore } from '@/app/active-document';
import { useNavigationScope } from '@/app/navigation';
import {
  deactivateFileSession, getActiveFileSession, registerFileTypeHandler, requestSave,
  type FileSessionDescriptor,
} from '@/domains/workspace/services/file-manager';
import { registerWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { useLayoutStore } from '../store/layoutStore';
import { installDocumentTabsSync } from './documentTabs';
import { openProjectWorkspaceFromSidebar } from './openProjectWorkspaceFromSidebar';
import { startProjectPlanningConversation } from './startProjectPlanningConversation';
import { createWorkspaceNavigation } from './workspaceNavigation';

const mocks = vi.hoisted(() => ({
  loadConversation: vi.fn(), startDraft: vi.fn(), loadTree: vi.fn(async () => undefined),
}));
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: { 'read-document': vi.fn() } }));
vi.mock('@/shared/ports/documentSurfaceRuntimePort', () => ({
  getDocumentSurfaceRuntimePort: () => ({ waitForSurfaceReady: async () => undefined }),
}));
vi.mock('@/domains/workspace/services/file-manager/handlers/markdown', () => ({ markdownHandler: {} }));
vi.mock('@/app/plugins/registry', () => ({
  getDocumentTypeByActiveType: (type: string) => ({
    pluginId: type, activeDocumentType: type, fileSessionType: type,
  }),
}));
vi.mock('@/app/plugins/enabledPluginsStore', () => ({
  useEnabledPluginsStore: () => ({ isPluginEnabled: () => true }),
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
vi.mock('@/domains/workspace/tree', () => ({
  useWorkspaceTree: () => ({ ensureProjectTreeLoaded: mocks.loadTree }),
}));
vi.mock('@/domains/workspace/features/project-overview/store/projectKnowledgeBaseModalStore', () => ({
  useProjectKnowledgeBaseModalStore: () => ({ close: vi.fn() }),
}));

const open = vi.fn<(session: FileSessionDescriptor) => Promise<void>>();
const close = vi.fn(async () => undefined);
const save = vi.fn(async () => true);
const navigation = createWorkspaceNavigation();
const plan = { projectId: 'P', documentId: 'plan', type: 'editor', displayName: '计划' };
const report = { ...plan, documentId: 'report' };
const chatInP = { conversationId: 'chat-p', scope: { kind: 'project', projectId: 'P' } } as const;
const chatInQ = { conversationId: 'chat-q', scope: { kind: 'project', projectId: 'Q' } } as const;
const layout = () => useLayoutStore().state;
let watchers: ReturnType<typeof effectScope>;

/** 计划有未保存的修改，保存要等到调用返回的函数才完成。 */
function holdSave(): (saved?: boolean) => void {
  let finish: (saved: boolean) => void = () => undefined;
  useFileStore().setDirty(true);
  save.mockImplementationOnce(() => new Promise<boolean>(resolve => {
    finish = saved => {
      useFileStore().setDirty(!saved);
      resolve(saved);
    };
  }));
  return (saved = true) => finish(saved);
}

async function expectPlanStillEditable(): Promise<void> {
  expect(useNavigationScope().currentProjectId).toBe('P');
  expect(layout()).toMatchObject({ scene: { kind: 'workspace' }, activeDocument: { id: 'plan' } });
  expect(useLayoutStore().documentOpening).toBe(false);
  expect(getActiveFileSession()?.documentId).toBe('plan');
  expect(useFileStore().currentFilePath).toBe('plan');
  useFileStore().setDirty(true);
  save.mockClear();
  expect(await requestSave('manual')).toBe(true);
  expect(save).toHaveBeenCalledOnce();
  useFileStore().setDirty(false);
}

beforeEach(async () => {
  vi.resetAllMocks();
  save.mockResolvedValue(true);
  mocks.loadConversation.mockResolvedValue({ status: 'committed' });
  setActivePinia(createPinia());
  registerWorkspaceNavigationPort(navigation);
  useFileStore().setAutoSaveInterval(0);
  useLayoutStore().setWorkspaceStageWidth(1400);
  useNavigationScope().enterProject('P');
  registerFileTypeHandler({ type: 'editor', open, close, save });
  watchers = effectScope();
  watchers.run(installDocumentTabsSync);
  await navigation.openDocument(plan);
  await nextTick();
});

afterEach(async () => {
  watchers.stop();
  await deactivateFileSession();
});

it.each([
  ['另一项目的对话', () => navigation.openConversation(chatInQ)],
  ['另一项目', () => openProjectWorkspaceFromSidebar('Q')],
  ['另一项目的概览', () => navigation.openProjectOverview('Q')],
  ['另一项目的文件', () => navigation.openDocument({ ...report, projectId: 'Q' })],
  ['插件页', () => navigation.openPluginStore()],
  ['本项目的另一个文件', () => navigation.openDocument(report)],
])('先点%s，保存期间改点本项目的对话：立即显示对话，原文件仍能编辑和保存', async (_name, first) => {
  const finishSave = holdSave();
  const superseded = first();
  await vi.waitFor(() => expect(save).toHaveBeenCalled());

  // 旧文件还没保存完，后点的对话不需要等它。
  await navigation.openConversation(chatInP);
  expect(mocks.loadConversation.mock.calls.map(([id]) => id)).toEqual(['chat-p']);

  finishSave();
  await superseded;
  expect(close).not.toHaveBeenCalled();
  expect(mocks.loadConversation).toHaveBeenCalledOnce();
  expect(mocks.startDraft).not.toHaveBeenCalled();
  expect(useNavigationScope().getLastActiveConversation(chatInQ.scope)).toBeNull();
  await expectPlanStillEditable();
});

it('先点另一个文件，保存期间又点回原文件：原文件不停用、不重新载入', async () => {
  open.mockClear();
  const finishSave = holdSave();
  const superseded = navigation.openDocument(report);
  await vi.waitFor(() => expect(save).toHaveBeenCalled());
  const selected = navigation.openDocument(plan);
  finishSave();
  await Promise.all([superseded, selected]);
  expect(open).not.toHaveBeenCalled();
  await expectPlanStillEditable();
});

it('先点的保存失败时，后点的对话不受影响，修改仍在', async () => {
  const finishSave = holdSave();
  const superseded = navigation.openConversation(chatInQ);
  await vi.waitFor(() => expect(save).toHaveBeenCalled());
  await navigation.openConversation(chatInP);
  finishSave(false);
  await superseded;
  expect(useFileStore().isDirty).toBe(true);
  await expectPlanStillEditable();
});

it('旧文件已经开始关闭才改点本项目的对话：重新载入原文件后再显示对话', async () => {
  let finishClose: () => void = () => undefined;
  close.mockImplementationOnce(() => new Promise<undefined>(resolve => { finishClose = () => resolve(undefined); }));
  open.mockClear();
  const superseded = navigation.openConversation(chatInQ);
  await vi.waitFor(() => expect(close).toHaveBeenCalled());
  const selected = navigation.openConversation(chatInP);
  finishClose();
  await Promise.all([superseded, selected]);
  expect(open).toHaveBeenCalledOnce();
  expect(mocks.loadConversation.mock.calls.map(([id]) => id)).toEqual(['chat-p']);
  await expectPlanStillEditable();
});

it.each([
  ['概览', () => navigation.openProjectOverview('P'), 'project-overview'],
  ['插件页', () => navigation.openPluginStore(), 'plugin-store'],
])('连续跨项目后点%s，停在最后点的页面，返回时原文件可编辑', async (_name, last, scene) => {
  const finishSave = holdSave();
  const first = navigation.openConversation(chatInQ);
  await vi.waitFor(() => expect(save).toHaveBeenCalled());
  const second = openProjectWorkspaceFromSidebar('Q');
  const third = last();
  finishSave();
  await Promise.all([first, second, third]);
  expect(layout()).toMatchObject({ scene: { kind: scene }, activeDocument: null });
  expect(useNavigationScope().currentProjectId).toBe('P');
  expect(mocks.loadConversation).not.toHaveBeenCalled();
  expect(mocks.startDraft).not.toHaveBeenCalled();
  await navigation.returnToWorkspace();
  await expectPlanStillEditable();
});

it('先点另一项目，保存期间改点它的对话：显示对话，不被先点的新草稿盖掉', async () => {
  const finishSave = holdSave();
  const superseded = openProjectWorkspaceFromSidebar('Q');
  await vi.waitFor(() => expect(save).toHaveBeenCalled());
  const selected = navigation.openConversation(chatInQ);
  finishSave();
  await Promise.all([superseded, selected]);
  expect(useNavigationScope().currentProjectId).toBe('Q');
  expect(layout().activeDocument).toBeNull();
  expect(getActiveFileSession()).toBeNull();
  expect(mocks.startDraft).not.toHaveBeenCalled();
  expect(mocks.loadConversation).toHaveBeenCalledOnce();
});

it('准备为另一项目开始规划时改点别处，不向当前对话发出规划消息', async () => {
  const finishSave = holdSave();
  const send = vi.fn(async () => true);
  const planning = startProjectPlanningConversation({
    project: { id: 'Q', name: 'Q', description: '' },
    openProjectWorkspace: id => openProjectWorkspaceFromSidebar(id, { startNewConversation: true }),
    chooseAgent: async () => undefined,
    send,
    resolveInitialMessage: () => '规划',
  });
  await vi.waitFor(() => expect(save).toHaveBeenCalled());
  await navigation.openConversation(chatInP);
  finishSave();
  expect(await planning).toBe(false);
  expect(send).not.toHaveBeenCalled();
  await expectPlanStillEditable();
});

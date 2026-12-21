// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope, nextTick } from 'vue';
import { useFileStore } from '@/app/active-document';
import { useDocumentTabsStore } from '@/app/document-tabs';
import { useNavigationScope } from '@/app/navigation';
import { documentSaveNotificationKey, useNotificationStore } from '@/app/notification';
import {
  deactivateFileSession, getActiveFileSession, registerFileTypeHandler, requestSave,
  type FileSessionDescriptor,
} from '@/domains/workspace/services/file-manager';
import { registerWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { useLayoutStore } from '../store/layoutStore';
import { closeDocumentTabIds, closeOtherDocumentTabIds, installDocumentTabsSync } from './documentTabs';
import { createWorkspaceNavigation } from './workspaceNavigation';

const ready = vi.hoisted(() => vi.fn<(surface: unknown, options: { signal: AbortSignal }) => Promise<void>>());
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: { 'read-document': vi.fn() } }));
vi.mock('@/shared/ports/documentSurfaceRuntimePort', () => ({
  getDocumentSurfaceRuntimePort: () => ({ waitForSurfaceReady: ready }),
}));
vi.mock('@/domains/workspace/services/file-manager/handlers/markdown', () => ({ markdownHandler: {} }));
vi.mock('@/app/plugins/registry', () => ({
  getDocumentTypeByActiveType: (type: string) => ({
    pluginId: type, activeDocumentType: type, fileSessionType: type, deferSurfaceUntilOpen: type === 'deferred',
  }),
}));
vi.mock('@/app/plugins/enabledPluginsStore', () => ({
  useEnabledPluginsStore: () => ({ isPluginEnabled: () => true }),
}));
vi.mock('@/domains/conversation/history/loader', () => ({ useHistoryLoader: vi.fn() }));
vi.mock('@/domains/conversation/store/assistantStore', () => ({ useAssistantStore: vi.fn() }));
vi.mock('@/domains/workspace/tree', () => ({ useWorkspaceTree: vi.fn() }));
vi.mock('@/domains/workspace/features/project-overview/store/projectKnowledgeBaseModalStore', () => ({
  useProjectKnowledgeBaseModalStore: () => ({ close: vi.fn() }),
}));

const open = vi.fn<(session: FileSessionDescriptor) => Promise<void>>();
const save = vi.fn(async () => true);
const navigation = createWorkspaceNavigation();
const request = { projectId: 'project', documentId: 'article', type: 'editor' };
const tabs = () => useDocumentTabsStore().stateFor(request.projectId);
let watchers: ReturnType<typeof effectScope>;

beforeEach(() => {
  vi.resetAllMocks();
  setActivePinia(createPinia());
  registerWorkspaceNavigationPort(navigation);
  useFileStore().setAutoSaveInterval(0);
  useNavigationScope().enterProject(request.projectId);
  for (const type of ['editor', 'deferred']) registerFileTypeHandler({ type, open, save });
  watchers = effectScope();
  watchers.run(installDocumentTabsSync);
});

afterEach(async () => {
  watchers.stop();
  await deactivateFileSession();
});

it('读取失败后不留下可输入的文档和标签', async () => {
  open.mockRejectedValueOnce(new Error('read failed'));
  await expect(navigation.openDocument(request)).rejects.toThrow('read failed');
  await nextTick();
  expect({
    document: useLayoutStore().state.activeDocument, tabs: tabs().tabs,
    session: getActiveFileSession(), path: useFileStore().currentFilePath,
  }).toEqual({ document: null, tabs: [], session: null, path: null });
});

it.each(['editor', 'deferred'])('切换到 %s 失败后恢复原标签和可保存的会话', async type => {
  await navigation.openDocument(request);
  await nextTick();
  const original = tabs();
  open.mockRejectedValueOnce(new Error('missing'));
  await expect(navigation.openDocumentTarget({ ...request, documentId: 'other', type })).rejects.toThrow('missing');
  await nextTick();
  expect(tabs()).toEqual(original);
  expect(useLayoutStore().state.activeDocument?.id).toBe(request.documentId);
  expect(getActiveFileSession()?.documentId).toBe(request.documentId);
  expect(useFileStore().currentFilePath).toBe(request.documentId);
  expect(await requestSave('manual')).toBe(true);
  expect(save).toHaveBeenCalledTimes(2);
});

it('等待界面超时不登记标签，延后挂载的会话也要关闭', async () => {
  ready.mockRejectedValueOnce(new Error('timeout'));
  await expect(navigation.openDocument({ ...request, type: 'deferred' })).rejects.toThrow('timeout');
  expect(useLayoutStore().state.activeDocument).toBeNull();
  expect(tabs().tabs).toEqual([]);
  expect(getActiveFileSession()).toBeNull();
  expect(useFileStore().currentFilePath).toBeNull();
});

it('同项目内取消等待时恢复先前的文档', async () => {
  await navigation.openDocument(request);
  const started = waitForMount();
  const pending = navigation.openDocument({ ...request, documentId: 'cancelled' });
  await started;
  await navigation.openWorkspace({ kind: 'project', projectId: request.projectId });
  await pending;
  expect(useLayoutStore().state.activeDocument?.id).toBe(request.documentId);
  expect(getActiveFileSession()?.documentId).toBe(request.documentId);
  expect(tabs().recent).toEqual([request.documentId]);
});

function waitForMount(): Promise<void> {
  return new Promise(resolve => {
    ready.mockImplementationOnce(async (_surface, { signal }) => {
      resolve();
      await new Promise<void>(finish => signal.addEventListener('abort', () => finish(), { once: true }));
    });
  });
}

it('连续打开时先前请求的取消不会撤销后来成功的文档', async () => {
  const started = waitForMount();
  const pending = navigation.openDocument(request);
  await started;
  expect(tabs().tabs).toEqual([]);
  const selected = navigation.openDocument({ ...request, documentId: 'selected' });
  await Promise.all([pending, selected]);
  expect(useLayoutStore().state.activeDocument?.id).toBe('selected');
  expect(tabs().recent).toEqual(['selected']);
  expect(getActiveFileSession()?.documentId).toBe('selected');
});

it('打开过程中改选另一文档，旧读取退出后新文档能保存并关闭', async () => {
  const started = new Promise<void>(resolve => {
    open.mockImplementationOnce(async ({ openSignal }) => {
      resolve();
      await new Promise<void>(finish => openSignal?.addEventListener('abort', () => finish(), { once: true }));
    });
  });
  const pending = navigation.openDocument(request);
  await started;
  const selected = navigation.openDocument({ ...request, documentId: 'selected' });
  await Promise.all([pending, selected]);
  expect(tabs().recent).toEqual(['selected']);
  expect(getActiveFileSession()?.documentId).toBe('selected');
  await navigation.closeWorkspaceDocument();
  expect(save).toHaveBeenCalledOnce();
  expect(useLayoutStore().state.activeDocument).toBeNull();
  expect(useNotificationStore().visible).toHaveLength(0);
});

it('无会话时关闭、切换不误报，显式保存则失败并提示', async () => {
  await navigation.openEmptyProjectFiles('project');
  await navigation.closeWorkspaceDocument();
  expect(useNotificationStore().visible).toHaveLength(0);
  expect(await requestSave('manual')).toBe(false);
  expect(useNotificationStore().visible).toMatchObject([{ type: 'error' }]);
});

it('手动保存被静默拒绝时，未保存提示留到用户处理', async () => {
  await navigation.openDocument(request);
  useFileStore().setDirty(true);
  save.mockResolvedValueOnce(false);
  expect(await requestSave('manual')).toBe(false);
  expect(useNotificationStore().visible).toMatchObject([{ type: 'error', persistent: true }]);
});

it('最后一个标签在保存成功后才移除并关闭编辑器', async () => {
  await navigation.openDocument(request);
  const original = tabs();
  const pending = closeDocumentTabIds(request.projectId, [request.documentId]);
  const beforeSave = tabs();
  await pending;
  expect(beforeSave).toEqual(original);
  expect(save).toHaveBeenCalledOnce();
  expect(tabs()).toEqual({ tabs: [], recent: [], closed: original.tabs });
  expect(useLayoutStore().state.activeDocument).toBeNull();
  expect(getActiveFileSession()).toBeNull();
  expect(useNotificationStore().visible).toHaveLength(0);
});

it('关闭时保存失败保留标签、编辑器、未保存内容和关闭历史，并提示失败', async () => {
  await navigation.openDocument(request);
  useFileStore().setDirty(true);
  const original = tabs();
  save.mockResolvedValueOnce(false);
  await closeDocumentTabIds(request.projectId, [request.documentId]);
  expect(tabs()).toEqual(original);
  expect(useLayoutStore().state.activeDocument?.id).toBe(request.documentId);
  expect(getActiveFileSession()?.documentId).toBe(request.documentId);
  expect(useFileStore().isDirty).toBe(true);
  expect(useNotificationStore().visible).toMatchObject([{ type: 'error', persistent: true }]);
});

it('批量关闭被保存拒绝时保留具体错误，重试成功后才切换到剩余标签', async () => {
  await navigation.openDocument(request);
  await navigation.openDocument({ ...request, documentId: 'second' });
  await navigation.openDocument({ ...request, documentId: 'third' });
  const original = tabs();
  save.mockImplementationOnce(async () => {
    useNotificationStore().show('文档已被修改', 'error', { recoveryKey: documentSaveNotificationKey('third') });
    return false;
  });
  await closeOtherDocumentTabIds(request.projectId, request.documentId);
  expect(tabs()).toEqual(original);
  expect(useNotificationStore().visible).toMatchObject([{ message: '文档已被修改', persistent: true }]);
  expect(useLayoutStore().state.activeDocument?.id).toBe('third');
  expect(getActiveFileSession()?.documentId).toBe('third');
  await closeOtherDocumentTabIds(request.projectId, request.documentId);
  expect(tabs().recent).toEqual([request.documentId]);
  expect(useNotificationStore().visible).toEqual([]);
  expect(tabs().closed.map(tab => tab.id)).toEqual(['second', 'third']);
  expect(getActiveFileSession()?.documentId).toBe(request.documentId);
});

it('手动保存连续失败后自动保存成功，只撤下对应文档的失败', async () => {
  await navigation.openDocument(request);
  const notices = useNotificationStore();
  save.mockResolvedValueOnce(false).mockResolvedValueOnce(false);
  expect(await requestSave('manual')).toBe(false);
  expect(await requestSave('manual')).toBe(false);
  expect(notices.visible).toHaveLength(1);
  const first = notices.visible[0]!;
  // 关闭运行会话不代表已经保存。重新打开后仍按文档而非编辑器实例撤回。
  await deactivateFileSession();
  await navigation.openDocument({ ...request, documentId: 'second' });
  save.mockResolvedValueOnce(false);
  expect(await requestSave('manual')).toBe(false);
  expect(notices.visible.map(entry => entry.message)).toEqual([first.message, first.message]);
  expect(await requestSave('auto')).toBe(true);
  expect(notices.visible).toEqual([first]);
  await navigation.openDocument(request);
  expect(await requestSave('manual')).toBe(true);
  expect(notices.visible).toEqual([]);
});

it('保存期间其他文档报错，不会掩盖当前文档的静默拒绝', async () => {
  await navigation.openDocument(request);
  const notices = useNotificationStore();
  save.mockImplementationOnce(async () => {
    notices.show('另一文档未保存', 'error', { recoveryKey: documentSaveNotificationKey('other') });
    return false;
  });
  expect(await requestSave('manual')).toBe(false);
  expect(notices.visible).toHaveLength(2);
  expect(await requestSave('manual')).toBe(true);
  expect(notices.visible.map(entry => entry.message)).toEqual(['另一文档未保存']);
});

it('旧稿已落库但关闭期间又有输入，继续提示未保存直到下一次关闭成功', async () => {
  await navigation.openDocument(request);
  const notices = useNotificationStore();
  const file = useFileStore();
  const recoveryKey = documentSaveNotificationKey(request.documentId);
  notices.show('先前提交失败', 'error', { recoveryKey });
  save.mockImplementationOnce(async () => {
    // 正文提交回执只解决已捕获的那份快照，离开前还要检查后续输入。
    notices.hide(recoveryKey);
    file.setDirty(true);
    return true;
  });
  await closeDocumentTabIds(request.projectId, [request.documentId]);
  expect(tabs().tabs).toHaveLength(1);
  expect(notices.visible).toMatchObject([{ recoveryKey, persistent: true }]);
  expect(notices.visible[0]?.message).not.toBe('先前提交失败');
  save.mockImplementationOnce(async () => { file.setDirty(false); return true; });
  await closeDocumentTabIds(request.projectId, [request.documentId]);
  expect(tabs().tabs).toEqual([]);
  expect(notices.visible).toEqual([]);
});

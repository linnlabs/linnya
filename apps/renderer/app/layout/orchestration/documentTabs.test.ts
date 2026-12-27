// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  closeDocumentTabs,
  createDocumentTabsState,
  openDocumentTab,
  useDocumentTabsStore,
  type DocumentTab,
} from '@/app/document-tabs';
import {
  registerWorkspaceNavigationPort,
  type WorkspaceNavigationPort,
} from '@/shared/ports/workspaceNavigationPort';
import { reopenClosedDocumentTab } from './documentTabs';

function tab(id: string): DocumentTab {
  return { id, type: 'editor', projectId: 'project-1', displayName: id, parentId: null };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('reopenClosedDocumentTab', () => {
  const openDocument = vi.fn<WorkspaceNavigationPort['openDocument']>();
  /** 文档真正打开后，应用壳会把它记成标签。 */
  let markOpened: (id: string) => void = () => undefined;

  beforeEach(() => {
    setActivePinia(createPinia());
    openDocument.mockReset();
    const port: WorkspaceNavigationPort = {
      openWorkspace: async () => true,
      openEmptyProjectFiles: async () => true,
      openKnowledgeBase: async () => true,
      openPluginStore: async () => true,
      openProjectOverview: async () => true,
      openScheduledTasks: async () => true, openWorkbench: async () => true,
      openCustomAgents: async () => true,
      returnToWorkspace: async () => true,
      openDocumentTarget: async () => true,
      openDocumentByNodeType: async () => true,
      openConversation: async () => true,
      openDraftConversation: async () => true,
      openDocument,
      toggleWorkspacePanePlacement: () => undefined,
      toggleWorkspaceRightPaneVisibility: () => undefined,
      closeWorkspaceDocument: async () => undefined,
    };
    registerWorkspaceNavigationPort(port);
    const store = useDocumentTabsStore();
    markOpened = id => store.update('project-1', state => openDocumentTab(state, tab(id)));
    let state = openDocumentTab(createDocumentTabsState(), tab('a'));
    state = openDocumentTab(state, tab('b'));
    state = openDocumentTab(state, tab('c'));
    store.update('project-1', () => closeDocumentTabs(state, ['a']).state);
  });

  it('打开被后续点击接管时，标签仍留在关闭列表里，下次还能重新打开', async () => {
    const pendingOpen = deferred<boolean>();
    openDocument.mockReturnValueOnce(pendingOpen.promise);
    const reopening = reopenClosedDocumentTab('project-1');
    await vi.waitFor(() => expect(openDocument).toHaveBeenCalledOnce());
    pendingOpen.resolve(false);
    await reopening;

    expect(useDocumentTabsStore().stateFor('project-1').closed.map(item => item.id)).toEqual(['a']);

    openDocument.mockImplementationOnce(async request => {
      markOpened(request.documentId);
      return true;
    });
    await reopenClosedDocumentTab('project-1');
    expect(openDocument).toHaveBeenLastCalledWith(expect.objectContaining({ documentId: 'a' }));
    expect(useDocumentTabsStore().stateFor('project-1').closed).toEqual([]);
  });

  it('打开失败时标签仍留在关闭列表里', async () => {
    openDocument.mockRejectedValueOnce(new Error('read failed'));

    await expect(reopenClosedDocumentTab('project-1')).rejects.toThrow('read failed');

    expect(useDocumentTabsStore().stateFor('project-1').closed.map(item => item.id)).toEqual(['a']);
  });

  it('等待打开期间又关闭了别的标签，成功后只移出这次重新打开的标签，不覆盖新变化', async () => {
    const pendingOpen = deferred<boolean>();
    openDocument.mockReturnValueOnce(pendingOpen.promise);
    const reopening = reopenClosedDocumentTab('project-1');
    await vi.waitFor(() => expect(openDocument).toHaveBeenCalledOnce());
    const store = useDocumentTabsStore();
    store.update('project-1', state => closeDocumentTabs(state, ['c']).state);

    markOpened('a');
    pendingOpen.resolve(true);
    await reopening;

    const state = store.stateFor('project-1');
    expect(state.closed.map(item => item.id)).toEqual(['c']);
    expect(state.tabs.map(item => item.id)).toEqual(['b', 'a']);
  });
});

// @vitest-environment jsdom

import {
  createApp,
  defineComponent,
  h,
  nextTick,
  type App,
} from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import type { WorkspaceNodeTransferResult } from '@app/schemas';
import { createWorkspaceNodeTransfer } from '@/app/layout/orchestration/workspaceNodeTransfer';
import WorkspaceStage from './WorkspaceStage.vue';

vi.mock('@/app/pages/ChatCentricPage/ChatCentricPage.vue', () => ({
  default: defineComponent({
    name: 'ChatCentricPageStub',
    setup: () => () => h('main', { class: 'chat-centric-page-stub' }),
  }),
}));

vi.mock('@/app/layout/components/PaneDivider.vue', () => ({
  default: defineComponent({
    name: 'PaneDividerStub',
    setup: () => () => h('div', { class: 'pane-divider-stub' }),
  }),
}));

vi.mock('@/app/layout/document/DocumentPane.vue', () => ({
  __esModule: true,
  default: defineComponent({
    name: 'DocumentPaneStub',
    setup: () => () => h('main', { class: 'document-pane-stub' }),
  }),
}));

vi.mock('@/app/layout/chat/ConversationSidePane.vue', () => ({
  __esModule: true,
  default: defineComponent({
    name: 'ConversationSidePaneStub',
    inheritAttrs: false,
    props: {
      isActive: { type: Boolean, required: true },
    },
    setup(props, { attrs }) {
      return () => h('aside', {
        ...attrs,
        class: ['conversation-side-pane-stub', attrs.class],
        'data-active': String(props.isActive),
      });
    },
  }),
}));

vi.mock('@/app/layout/composables/useLayoutLocalization', () => ({
  useLayoutLocalization: () => ({ layoutMessage: (key: string) => key }),
}));

vi.mock('@/app/layout/composables/useRightPaneResize', () => ({
  useRightPaneResize: () => ({ startResize: vi.fn() }),
}));

vi.mock('@/app/layout/composables/useWorkspaceStageMeasurement', () => ({
  useWorkspaceStageMeasurement: vi.fn(),
}));

const transferMocks = vi.hoisted(() => ({
  inspect: vi.fn(),
  transfer: vi.fn(),
  saveBeforeAction: vi.fn(async () => true),
  deactivateIfActiveDocument: vi.fn(async () => undefined),
}));
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: { 'inspect-node-transfer': transferMocks.inspect, 'transfer-node': transferMocks.transfer } }));
vi.mock('@/app/navigation', () => ({ useNavigationScope: () => ({ currentProjectId: 'project-1' }) }));
vi.mock('@/domains/workspace/tree', () => ({ useWorkspaceTree: () => ({ projectTree: [], reloadActiveProjectTree: vi.fn(async () => undefined) }) }));
vi.mock('@/domains/workspace/services/file-manager', () => ({ saveBeforeAction: transferMocks.saveBeforeAction, deactivateIfActiveDocument: transferMocks.deactivateIfActiveDocument }));
vi.mock('@/domains/workspace/functions/resolveCurrentWorkspaceMessage', () => ({ resolveCurrentWorkspaceMessage: () => 'save failed' }));
vi.mock('@/app/layout/orchestration/workspaceNodeRemoval', () => ({
  flattenLoadedWorkspaceTree: () => [],
  reconcilePageSelectionAfterRemoval: async () => undefined,
  refreshRemovedNodeParent: async () => undefined,
}));

async function flushAsyncComponents(): Promise<void> {
  await Promise.resolve();
  await nextTick();
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  await nextTick();
}

function dispatchWidthTransitionEnd(element: HTMLElement): void {
  const event = new Event('transitionend', { bubbles: true });
  Object.defineProperty(event, 'propertyName', { value: 'width' });
  element.dispatchEvent(event);
}

describe('WorkspaceStage conversation drawer geometry', () => {
  let app: App<Element> | null;
  let container: HTMLElement;
  let pinia: Pinia;

  beforeEach(() => {
    localStorage.clear();
    pinia = createPinia();
    setActivePinia(pinia);
    container = document.createElement('div');
    document.body.appendChild(container);
    app = null;
    transferMocks.inspect.mockReset();
    transferMocks.transfer.mockReset();
    transferMocks.saveBeforeAction.mockReset().mockResolvedValue(true);
    transferMocks.deactivateIfActiveDocument.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    app?.unmount();
    container.remove();
  });

  it('外框开合时保持大宽度对话正文不变，并在收起动画结束后才停用内容', async () => {
    const layoutStore = useLayoutStore();
    layoutStore.setWorkspaceStageWidth(1_600);
    layoutStore.openDocument({
      type: 'editor',
      id: 'document-1',
      projectId: 'project-1',
    });
    layoutStore.setPreferredRightPaneWidth(900);

    app = createApp(WorkspaceStage);
    app.use(pinia);
    app.mount(container);
    await flushAsyncComponents();

    const frame = container.querySelector<HTMLElement>('.workspace-stage__right-pane-frame');
    const content = container.querySelector<HTMLElement>('.conversation-side-pane-stub');
    expect(frame?.style.width).toBe('900px');
    expect(content?.style.width).toBe('900px');
    expect(content?.dataset.active).toBe('true');

    layoutStore.toggleWorkspaceRightPaneVisibility();
    await nextTick();

    expect(frame?.style.width).toBe('0px');
    expect(content?.style.width).toBe('900px');
    expect(content?.dataset.active).toBe('true');

    dispatchWidthTransitionEnd(frame as HTMLElement);
    await nextTick();
    expect(content?.dataset.active).toBe('false');

    layoutStore.toggleWorkspaceRightPaneVisibility();
    await nextTick();

    expect(frame?.style.width).toBe('900px');
    expect(content?.style.width).toBe('900px');
    expect(content?.dataset.active).toBe('true');
  });

  it('跨项目移动命中活动文档时锁定文档区直至失败恢复或停用结束，不涉及的移动不阻断', async () => {
    const layoutStore = useLayoutStore();
    layoutStore.setWorkspaceStageWidth(1_600);
    layoutStore.openDocument({ type: 'editor', id: 'doc-1', projectId: 'project-1' });
    app = createApp(WorkspaceStage);
    app.use(pinia);
    app.mount(container);
    await flushAsyncComponents();

    const frame = container.querySelector<HTMLElement>('.workspace-stage__document-frame');
    const isInert = () => Boolean(frame && (frame.inert || (frame.hasAttribute('inert') && frame.getAttribute('inert') !== 'false')));
    const makeResult = (nodeId: string, movedNodeIds: string[]): WorkspaceNodeTransferResult => ({
      nodeId, nodeType: 'folder', nodeName: nodeId, sourceProjectId: 'project-1',
      sourceParentId: null, targetProjectId: 'project-2', targetParentId: null, movedNodeIds,
    });
    const transfer = createWorkspaceNodeTransfer();
    expect(isInert()).toBe(false);

    // 不涉及活动文档的移动不锁定文档区
    const unrelatedData = makeResult('other-folder', ['other-folder', 'doc-other']);
    const unrelatedIpc = Promise.withResolvers<{ success: true; data: WorkspaceNodeTransferResult }>();
    transferMocks.inspect.mockResolvedValueOnce({ success: true, data: unrelatedData });
    transferMocks.transfer.mockReturnValueOnce(unrelatedIpc.promise);
    const unrelatedPending = transfer.transferNode({ nodeId: 'other-folder', targetProjectId: 'project-2' });
    await vi.waitFor(() => expect(transferMocks.transfer).toHaveBeenCalledTimes(1));
    expect(isInert()).toBe(false);
    unrelatedIpc.resolve({ success: true, data: unrelatedData });
    await unrelatedPending;

    // 命中活动文档：保存前生效 inert，等待 IPC 期间持续锁定，IPC 失败后恢复
    const hitData = makeResult('folder-1', ['folder-1', 'doc-1']);
    const failedIpc = Promise.withResolvers<{ success: true; data: WorkspaceNodeTransferResult }>();
    transferMocks.inspect.mockResolvedValueOnce({ success: true, data: hitData });
    transferMocks.saveBeforeAction.mockImplementationOnce(async () => { expect(isInert()).toBe(true); return true; });
    transferMocks.transfer.mockReturnValueOnce(failedIpc.promise);
    const failedPending = transfer.transferNode({ nodeId: 'folder-1', targetProjectId: 'project-2' });
    await vi.waitFor(() => expect(transferMocks.transfer).toHaveBeenCalledTimes(2));
    expect(layoutStore.activeDocumentTransferring).toBe(true);
    expect(isInert()).toBe(true);
    failedIpc.reject(new Error('transfer ipc failed'));
    await expect(failedPending).rejects.toThrow('transfer ipc failed');
    await nextTick();
    expect(layoutStore.activeDocumentTransferring).toBe(false);
    expect(isInert()).toBe(false);

    // 成功时先停用活动文档，再解除锁定
    transferMocks.inspect.mockResolvedValueOnce({ success: true, data: hitData });
    transferMocks.transfer.mockResolvedValueOnce({ success: true, data: hitData });
    transferMocks.deactivateIfActiveDocument.mockImplementationOnce(async () => { expect(isInert()).toBe(true); });
    await transfer.transferNode({ nodeId: 'folder-1', targetProjectId: 'project-2' });
    await nextTick();
    expect(transferMocks.deactivateIfActiveDocument).toHaveBeenCalledWith('doc-1');
    expect(layoutStore.activeDocumentTransferring).toBe(false);
    expect(isInert()).toBe(false);
  });
});

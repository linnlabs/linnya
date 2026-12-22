// @vitest-environment jsdom

import Database from 'better-sqlite3';
import { createPinia, setActivePinia } from 'pinia';
import { computed, createApp, defineComponent, h, nextTick, ref, type App } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createWorkspaceOperationFailure } from 'src/electron-main/ipc/handlers/workspace/workspace-operation-failure';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { useNotificationStore } from '@/app/notification';
import { useWorkspaceProjectsStore } from '../../../store/WorkspaceProjectsStore';
import { useWorkspaceTree } from '../../../tree';
import { provideFileTreeKeyboard } from '../composables/useFileTreeKeyboard';

const backend = vi.hoisted(() => ({
  listNodes: vi.fn(),
  renameNode: vi.fn(),
}));
vi.mock('@/shared/ipc/workspaceGateway', () => ({
  workspaceGateway: {
    'list-vfs-nodes': backend.listNodes,
    'rename-node': backend.renameNode,
  },
}));

import TreeItem from './TreeItem.vue';

let db: Database.Database;
let workspace: WorkspaceService;
let app: App | undefined;
let host: HTMLDivElement;

beforeEach(() => {
  setActivePinia(createPinia());
  db = new Database(':memory:');
  for (const sql of CORE_SCHEMAS) db.exec(sql);
  db.prepare("INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', '项目', 1, 1)").run();
  workspace = new WorkspaceService(db);
  // 与 IPC 处理器同样的读写和失败映射，只省掉进程间传输。
  backend.listNodes.mockImplementation(async ({ projectId }: { projectId: string }) => ({
    success: true, data: workspace.getChildNodes(null, projectId),
  }));
  backend.renameNode.mockReset().mockImplementation(
    async ({ nodeId, newName }: { nodeId: string; newName: string }) => {
      try {
        workspace.renameNode(nodeId, newName);
        return { success: true };
      } catch (error) {
        return createWorkspaceOperationFailure(error, 'workspace.sidebar.node.renameFailed');
      }
    }
  );
  host = document.body.appendChild(document.createElement('div'));
});

afterEach(() => {
  app?.unmount();
  host.remove();
  db.close();
});

async function mountTree(): Promise<void> {
  useWorkspaceProjectsStore().markActiveProject('p');
  const tree = useWorkspaceTree();
  await tree.loadProjectTree('p');
  const Root = defineComponent(() => {
    provideFileTreeKeyboard({
      treeElement: ref(host),
      projectTree: computed(() => tree.projectTree),
      selectedNodeIds: ref(new Set<string>()),
    });
    return () => tree.projectTree.map((node, index) =>
      h(TreeItem, { key: node.id, node, position: index + 1, setSize: tree.projectTree.length }));
  });
  app = createApp(Root);
  app.mount(host);
  await nextTick();
}

function row(nodeId: string): HTMLElement {
  return host.querySelector<HTMLElement>(`[data-node-id="${nodeId}"]`)!;
}

/** 走用户的路径：打开行内编辑，改字，回车。 */
async function rename(nodeId: string, text: string): Promise<void> {
  if (!row(nodeId).querySelector('input')) {
    useWorkspaceTree().setRenameRequestNodeId(nodeId);
    await nextTick();
  }
  const input = row(nodeId).querySelector<HTMLInputElement>('input')!;
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(backend.renameNode.mock.settledResults.every(result => result.type !== 'incomplete')).toBe(true));
  await nextTick();
  await nextTick();
}

const isEditing = (nodeId: string) => row(nodeId).querySelector('input') !== null;
const notices = () => useNotificationStore().visible.map(item => item.message);

it.each([
  [' / / '],
  ['\\ /'],
  ['/'],
])('改名填“%s”时提示名称不能为空，数据库里仍是原名', async text => {
  const id = workspace.createFolder('p', '资料');
  await mountTree();
  await rename(id, text);
  expect(workspace.getNode(id)?.name).toBe('资料');
  expect(notices()).toEqual(['名称不能为空']);
  expect(isEditing(id)).toBe(true);
});

it.each([['/资料/'], [' / 资料 '], ['   ']])('改名填“%s”时等于没改，直接退出编辑、不写入', async text => {
  const id = workspace.createFolder('p', '资料');
  await mountTree();
  await rename(id, text);
  expect(backend.renameNode).not.toHaveBeenCalled();
  expect(workspace.getNode(id)?.name).toBe('资料');
  expect(isEditing(id)).toBe(false);
});

it('合法名称去掉分隔符和两端空白后保存，界面与数据库一致', async () => {
  const id = workspace.createFolder('p', '资料');
  await mountTree();
  await rename(id, ' / 2027 调研/ ');
  expect(workspace.getNode(id)?.name).toBe('2027 调研');
  expect(row(id).getAttribute('aria-label')).toBe('2027 调研');
  expect(isEditing(id)).toBe(false);
});

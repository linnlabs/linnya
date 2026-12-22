// @vitest-environment jsdom

import Database from 'better-sqlite3';
import { createPinia, setActivePinia } from 'pinia';
import { computed, createApp, defineComponent, h, nextTick, ref, type App } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createWorkspaceOperationFailure } from 'src/electron-main/ipc/handlers/workspace/workspace-operation-failure';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { useLocalizationStore } from '@app/localization';
import { useNotificationStore } from '@/app/notification';
import { ensureWorkspaceLocalizationRegistered } from '../../../orchestration/ensureWorkspaceLocalizationRegistered';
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

it.each([
  [' / 2027 调研/ ', '2027 调研'],
  ['A/B 对比', 'A-B 对比'],
])('改名填“%s”时保存为“%s”，界面与数据库一致', async (text, saved) => {
  const id = workspace.createFolder('p', '资料');
  await mountTree();
  await rename(id, text);
  expect(workspace.getNode(id)?.name).toBe(saved);
  expect(row(id).getAttribute('aria-label')).toBe(saved);
  expect(isEditing(id)).toBe(false);
});

it('旧文档的原名带分隔符：没动过就不改名，用户改一次就换成可用的名称', async () => {
  const id = workspace.createFolder('p', '资料');
  db.prepare('UPDATE workspace_nodes SET name = ? WHERE id = ?').run('1/2 季度', id);
  await mountTree();
  await rename(id, '1/2 季度');
  expect(backend.renameNode).not.toHaveBeenCalled();
  expect(workspace.getNode(id)?.name).toBe('1/2 季度');

  await rename(id, '1/2 季度汇总');
  expect(workspace.getNode(id)?.name).toBe('1-2 季度汇总');
});

it.each([
  ['zh-CN', '同一位置已存在名为“报告”的文件或文件夹'],
  ['en-US', 'An item named "报告" already exists in this folder'],
] as const)('%s：与同级重名时写明是重名，改成别的名字后只撤下这一条提示', async (locale, conflict) => {
  ensureWorkspaceLocalizationRegistered();
  useLocalizationStore().setCurrentLocale(locale);
  workspace.createFolder('p', '报告');
  const first = workspace.createFolder('p', '资料');
  const second = workspace.createFolder('p', '归档');
  await mountTree();

  await rename(first, '报告');
  await rename(second, '报告');
  expect(notices()).toEqual([conflict, conflict]);
  expect(workspace.getNode(first)?.name).toBe('资料');
  expect(isEditing(first)).toBe(true);

  // 继续改错时只留最近一条原因。
  await rename(first, ' / / ');
  expect(notices()).toHaveLength(2);
  expect(notices()).not.toEqual([conflict, conflict]);

  await rename(first, '调研');
  expect(workspace.getNode(first)?.name).toBe('调研');
  expect(isEditing(first)).toBe(false);
  expect(useNotificationStore().visible).toMatchObject([
    { recoveryKey: `workspace.rename:${second}`, message: conflict },
  ]);

  // 改名失败与目录是否读取成功无关，不能让下次进入项目重读整棵树。
  backend.listNodes.mockClear();
  await useWorkspaceTree().ensureProjectTreeLoaded('p');
  expect(backend.listNodes).not.toHaveBeenCalled();
});

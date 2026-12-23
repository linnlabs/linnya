// @vitest-environment jsdom

import Database from 'better-sqlite3';
import { createPinia, setActivePinia } from 'pinia';
import { createApp, defineComponent, h, nextTick, type App } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { useUIStore } from '@/shared/stores/ui';
import { WORKSPACE_TREE_DRAG_TYPES } from '../../../definitions/workspaceTreeDrag';
import { useWorkspaceProjectsStore } from '../../../store/WorkspaceProjectsStore';
import { useWorkspaceTree } from '../../../tree';

const backend = vi.hoisted(() => ({ listNodes: vi.fn(), moveNode: vi.fn(), renameNode: vi.fn() }));
vi.mock('@/shared/ipc/workspaceGateway', () => ({
  workspaceGateway: {
    'list-vfs-nodes': backend.listNodes,
    'move-node': backend.moveNode,
    'rename-node': backend.renameNode,
  },
}));

import FileTreeView from './FileTreeView.vue';

/** 项目里有一个含 200 份子目录的“资料”，展开后远超一屏。jsdom 不排版，按默认的 720px 视口计算。 */
const CHILD_COUNT = 200;
let db: Database.Database;
let workspace: WorkspaceService;
let app: App | undefined;
let host: HTMLDivElement;
let materialsId: string;
let childIds: string[];
let rootFileId: string;

beforeEach(async () => {
  setActivePinia(createPinia());
  // jsdom 没有实现这两个接口；节点 id 都是 UUID，不需要转义。
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  db = new Database(':memory:');
  for (const sql of CORE_SCHEMAS) db.exec(sql);
  db.prepare("INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', '项目', 1, 1)").run();
  workspace = new WorkspaceService(db);
  materialsId = workspace.createFolder('p', '资料');
  childIds = Array.from({ length: CHILD_COUNT }, (_, index) => (
    workspace.createFolder('p', `条目 ${String(index + 1).padStart(3, '0')}`, materialsId)
  ));
  rootFileId = workspace.createFolder('p', '顶层条目');
  db.prepare("UPDATE workspace_nodes SET type = 'document' WHERE id = ?").run(rootFileId);
  db.prepare("UPDATE workspace_nodes SET type = 'document' WHERE parent_id = ?").run(materialsId);
  backend.listNodes.mockImplementation(async ({ projectId, parentId }: { projectId: string; parentId?: string | null }) => ({
    success: true, data: workspace.getChildNodes(parentId ?? null, projectId),
  }));
  backend.moveNode.mockReset().mockImplementation(async ({ nodeId, newParentId }: { nodeId: string; newParentId: string | null }) => {
    workspace.moveNode(nodeId, newParentId);
    return { success: true };
  });
  backend.renameNode.mockReset().mockImplementation(async ({ nodeId, newName }: { nodeId: string; newName: string }) => {
    workspace.renameNode(nodeId, newName);
    return { success: true };
  });

  host = document.body.appendChild(document.createElement('div'));
  useWorkspaceProjectsStore().markActiveProject('p');
  const tree = useWorkspaceTree();
  await tree.loadProjectTree('p');
  app = createApp(defineComponent(() => () => h(FileTreeView, {
    projectTree: tree.projectTree,
    currentProjectName: '项目',
  })));
  app.mount(host);
  await tree.toggleExpand(materialsId);
  await vi.waitFor(() => expect(row(childIds[0]!)).not.toBeNull());
});

afterEach(() => {
  app?.unmount();
  host.remove();
  db.close();
  vi.unstubAllGlobals();
});

const row = (nodeId: string) => host.querySelector<HTMLElement>(`[data-node-id="${nodeId}"]`);
const mountedCount = () => host.querySelectorAll('[role="treeitem"]').length;

async function press(nodeId: string, key: string): Promise<void> {
  row(nodeId)!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  await nextTick();
  await nextTick();
}

async function scrollTo(top: number): Promise<void> {
  const element = host.querySelector<HTMLElement>('.tree-scroll-container')!;
  element.scrollTop = top;
  element.dispatchEvent(new Event('scroll'));
  await nextTick();
}

/** 拖动途中浏览器只给类型、读不到内容；放下时才读得到。 */
function drag(type: 'dragover' | 'drop', nodeId: string, draggedId: string): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', {
    value: {
      types: [WORKSPACE_TREE_DRAG_TYPES.itemId],
      dropEffect: 'none',
      getData: (key: string) => (type === 'drop' && key === WORKSPACE_TREE_DRAG_TYPES.itemId ? draggedId : ''),
    },
  });
  row(nodeId)!.dispatchEvent(event);
  return event;
}

it('只挂载可视范围附近的行，键盘仍能到达每一行', async () => {
  expect(mountedCount()).toBeLessThan(CHILD_COUNT / 2);
  const last = childIds[CHILD_COUNT - 1]!;
  expect(row(last)).toBeNull();

  row(materialsId)!.focus();
  await press(materialsId, 'End');
  expect(document.activeElement).toBe(row(rootFileId));
  await press(rootFileId, 'ArrowUp');
  expect(document.activeElement).toBe(row(last));
  expect(row(last)!.getAttribute('aria-posinset')).toBe(String(CHILD_COUNT));
  expect(row(last)!.getAttribute('aria-setsize')).toBe(String(CHILD_COUNT));
});

it('焦点所在的行滚出可视范围后还在，方向键从它继续走', async () => {
  const focused = childIds[2]!;
  row(focused)!.focus();
  await scrollTo(5000);
  expect(row(childIds[0]!)).toBeNull();
  expect(document.activeElement).toBe(row(focused));
  await press(focused, 'ArrowDown');
  expect(document.activeElement).toBe(row(childIds[3]!));
});

it('视野上方的目录多出一个文件时，正在看的行留在原处；停在最顶端时新文件照常出现', async () => {
  const tree = useWorkspaceTree();
  const element = host.querySelector<HTMLElement>('.tree-scroll-container')!;
  const topOf = (nodeId: string) => Number.parseFloat(row(nodeId)!.style.top) - element.scrollTop;
  const reading = childIds[60]!;
  await scrollTo(2000);
  const before = topOf(reading);
  const addFirstChild = async (name: string) => {
    workspace.createFolder('p', name, materialsId);
    await tree.loadNodeChildren(tree.findNodeById(materialsId)!);
    await nextTick();
  };

  await addFirstChild('新目录');
  expect(row(reading)!.getAttribute('aria-posinset')).toBe('62');
  expect(topOf(reading)).toBe(before);

  await scrollTo(0);
  await addFirstChild('又一个新目录');
  expect(row(childIds[0]!)!.getAttribute('aria-posinset')).toBe('3');
  expect(element.scrollTop).toBe(0);
});

it('改名请求落在没挂载的行上也会进入编辑，滚走再滚回来，没提交的名字还在', async () => {
  const target = childIds[150]!;
  expect(row(target)).toBeNull();
  useWorkspaceTree().setRenameRequestNodeId(target);
  await nextTick();
  await nextTick();
  const input = row(target)!.querySelector('input')!;
  expect(document.activeElement).toBe(input);
  input.value = '访谈纪要';
  input.dispatchEvent(new Event('input', { bubbles: true }));

  await scrollTo(0);
  await scrollTo(5000);
  expect(row(target)!.querySelector('input')).toBe(input);
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(workspace.getNode(target)?.name).toBe('访谈纪要'));
});

it('拖到目录里的文件上，移进它所在的目录；拖到顶层文件上，留给项目根目录处理', async () => {
  const onRoot = vi.fn();
  host.addEventListener('dragover', onRoot);
  host.addEventListener('drop', onRoot);

  drag('dragover', childIds[4]!, rootFileId);
  expect(useUIStore().draggedOverItemId).toBe(materialsId);
  drag('drop', childIds[4]!, rootFileId);
  await vi.waitFor(() => expect(workspace.getNode(rootFileId)?.parent_id).toBe(materialsId));
  expect(onRoot).not.toHaveBeenCalled();

  const otherRoot = workspace.createFolder('p', '另一个顶层条目');
  db.prepare("UPDATE workspace_nodes SET type = 'document' WHERE id = ?").run(otherRoot);
  await useWorkspaceTree().reloadActiveProjectTree();
  await press(materialsId, 'End');
  await vi.waitFor(() => expect(row(otherRoot)).not.toBeNull());
  drag('dragover', otherRoot, childIds[4]!);
  drag('drop', otherRoot, childIds[4]!);
  expect(onRoot).toHaveBeenCalledTimes(2);
  expect(workspace.getNode(childIds[4]!)?.parent_id).toBe(materialsId);
});

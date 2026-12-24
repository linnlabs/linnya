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

/** 项目里有一个含 200 份文档的“资料”，展开后远超一屏。 */
const CHILD_COUNT = 200;
const VIEWPORT_HEIGHT = 720;
let db: Database.Database;
let workspace: WorkspaceService;
let app: App | undefined;
let host: HTMLDivElement;
let materialsId: string;
let childIds: string[];
let rootFileId: string;
let panel: ReturnType<typeof simulatePanel>;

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
  panel = simulatePanel(host.querySelector<HTMLElement>('.tree-scroll-container')!);
  await tree.toggleExpand(materialsId);
  await vi.waitFor(() => expect(row(childIds[0]!)).not.toBeNull());
});

afterEach(() => {
  app?.unmount();
  host.remove();
  db.close();
  vi.unstubAllGlobals();
});

/**
 * jsdom 不排版，这里补上文件树要读的高度和滚动位置。与浏览器一致：
 * 内容变短时，滚动位置立刻被截断；切到“对话”时面板只是藏起来，两者都读成 0，写滚动位置无效，再显示时位置还在。
 */
function simulatePanel(element: HTMLElement) {
  let scrollTop = 0;
  const visibility = { shown: true };
  const clamp = (top: number): number => {
    const contentHeight = Number.parseFloat(host.querySelector<HTMLElement>('.file-tree-rows')!.style.height);
    return Math.max(0, Math.min(top, contentHeight - VIEWPORT_HEIGHT));
  };
  Object.defineProperties(element, {
    clientHeight: { get: () => (visibility.shown ? VIEWPORT_HEIGHT : 0) },
    scrollTop: {
      get: () => (visibility.shown ? (scrollTop = clamp(scrollTop)) : 0),
      set: (top: number) => { if (visibility.shown) scrollTop = clamp(top); },
    },
  });
  return visibility;
}

const row = (nodeId: string) => host.querySelector<HTMLElement>(`[data-node-id="${nodeId}"]`);
const mountedCount = () => host.querySelectorAll('[role="treeitem"]').length;

async function press(nodeId: string, key: string): Promise<void> {
  row(nodeId)!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  await nextTick();
  await nextTick();
}

/** 此刻落在视野里的行；没挂载的行不会算进来，所以有空白时会变少。 */
function rowsInView(): string[] {
  const { scrollTop } = host.querySelector<HTMLElement>('.tree-scroll-container')!;
  return [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')].flatMap(element => {
    const top = Number.parseFloat(element.style.top) - scrollTop;
    return top >= 0 && top < VIEWPORT_HEIGHT ? [element.dataset.nodeId ?? ''] : [];
  });
}

/** 一行离视野顶端多远。 */
function offsetInView(nodeId: string): number {
  return Number.parseFloat(row(nodeId)!.style.top) - host.querySelector('.tree-scroll-container')!.scrollTop;
}

/** 在“资料”里建几个目录，展开其中一个，把它放到视野最上面。 */
async function openGroupAtTop(groupCount: number, openIndex: number, childCount: number): Promise<string[]> {
  const tree = useWorkspaceTree();
  let groupIds: string[] = [];
  await changeInBackground(() => {
    groupIds = Array.from({ length: groupCount }, (_, index) => (
      workspace.createFolder('p', `${String(index + 1).padStart(2, '0')} 组`, materialsId)
    ));
    for (let index = 0; index < childCount; index += 1) workspace.createFolder('p', `子目录 ${index + 10}`, groupIds[openIndex]);
  });
  await tree.toggleExpand(groupIds[openIndex]!);
  await vi.waitFor(() => expect(tree.findNodeById(groupIds[openIndex]!)?.children).toHaveLength(childCount));
  await scrollTo(Number.parseFloat(row(groupIds[openIndex]!)!.style.top) + 6);
  return groupIds;
}

/** Agent 或别的窗口改了“资料”里的内容，侧栏随后重新读取。 */
async function changeInBackground(change: () => void): Promise<void> {
  const tree = useWorkspaceTree();
  change();
  await tree.loadNodeChildren(tree.findNodeById(materialsId)!);
  await nextTick();
}

async function scrollTo(top: number): Promise<void> {
  const element = host.querySelector<HTMLElement>('.tree-scroll-container')!;
  element.scrollTop = top;
  element.dispatchEvent(new Event('scroll'));
  await nextTick();
}

/** 拖动途中浏览器只给类型、读不到内容；放下时才读得到。 */
function drag(type: 'dragstart' | 'dragover' | 'drop', nodeId: string, draggedId: string): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', {
    value: {
      types: [WORKSPACE_TREE_DRAG_TYPES.itemId],
      dropEffect: 'none',
      setData: vi.fn(),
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
  const element = host.querySelector<HTMLElement>('.tree-scroll-container')!;
  const reading = childIds[60]!;
  await scrollTo(2000);
  const before = offsetInView(reading);
  await changeInBackground(() => workspace.createFolder('p', '新目录', materialsId));
  expect(row(reading)!.getAttribute('aria-posinset')).toBe('62');
  expect(offsetInView(reading)).toBe(before);

  // 键盘跳转会立刻改滚动位置，滚动事件下一帧才来；这中间树变了，要以真实位置为准。
  element.scrollTop = 5000;
  await changeInBackground(() => workspace.createFolder('p', '再一个新目录', materialsId));
  expect(element.scrollTop).toBe(5033);
  expect(rowsInView()).toHaveLength(22);

  await scrollTo(0);
  await changeInBackground(() => workspace.createFolder('p', '又一个新目录', materialsId));
  expect(row(childIds[0]!)!.getAttribute('aria-posinset')).toBe('4');
  expect(element.scrollTop).toBe(0);
});

it('快到底部时上方删掉一批文件，列表变短，正在看的行仍留在原处', async () => {
  const reading = childIds[185]!;
  await scrollTo(5900);
  const before = offsetInView(reading);
  await changeInBackground(() => childIds.slice(20, 120).forEach(id => workspace.deleteNode(id)));
  expect(offsetInView(reading)).toBe(before);
});

it('视野最上面的目录在别处被改名、带着子项排到后面时，下面正在看的行不动', async () => {
  const groupIds = await openGroupAtTop(6, 3, 1);
  const before = offsetInView(groupIds[4]!);
  await changeInBackground(() => workspace.renameNode(groupIds[3]!, '99 组'));
  expect(row(groupIds[3]!)!.getAttribute('aria-posinset')).toBe('6');
  expect(offsetInView(groupIds[4]!)).toBe(before);
});

it('整屏都是同一个目录的子项时，它在别处被改名、排到后面，眼前仍是这些子项', async () => {
  const groupIds = await openGroupAtTop(40, 0, 30);
  const shown = rowsInView();
  await changeInBackground(() => workspace.renameNode(groupIds[0]!, '99 组'));
  expect(row(groupIds[0]!)!.getAttribute('aria-posinset')).toBe('40');
  expect(rowsInView()).toEqual(shown);
});

it('切到“对话”期间多出文件，切回来时正在看的位置没有空白', async () => {
  await scrollTo(5000);
  const full = rowsInView().length;
  panel.shown = false;
  await changeInBackground(() => workspace.createFolder('p', '新目录', materialsId));
  panel.shown = true;
  expect(rowsInView()).toHaveLength(full);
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
  // 滚远之后才回车：这一行不能先被卸载，否则焦点回不来，键盘用户得从头找起。
  await scrollTo(0);
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() => expect(workspace.getNode(target)?.name).toBe('访谈纪要'));
  await vi.waitFor(() => expect(document.activeElement).toBe(row(target)));
});

it('按住后先滚动再拖，拖起的行没拿到过焦点；拖着它滚远后它还在，浏览器才能通知拖动结束', async () => {
  const dragged = childIds[150]!;
  row(materialsId)!.focus();
  await scrollTo(5000);
  drag('dragstart', dragged, dragged);
  await scrollTo(0);
  expect(row(dragged)).not.toBeNull();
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

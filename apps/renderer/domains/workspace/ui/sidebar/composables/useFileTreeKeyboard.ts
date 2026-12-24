import { computed, inject, nextTick, provide, ref, type ComputedRef, type InjectionKey, type Ref } from 'vue';
import type { WorkspaceNode } from '../../../definitions/workspaceTree';
import { flattenVisibleWorkspaceTree } from '../../../functions/flattenVisibleWorkspaceTree';
import type { FileTreeKeyAction, FileTreeKeyInput, FileTreeKeyboardNode } from '../definitions/fileTreeKeyboard';
import { resolveFileTreeKeyAction, resolveFileTreeRovingNodeId } from '../functions/fileTreeKeyboard';

interface FileTreeKeyboardContext {
  /** 当前唯一可被 Tab 停靠的节点；其余节点 tabindex=-1。 */
  readonly rovingNodeId: ComputedRef<string | null>;
  /** 节点被聚焦（键盘移动或鼠标点击）时登记，Tab 离开再回来仍落在这里。 */
  noteFocused(nodeId: string): void;
  /** 键盘移动：先改停靠点再聚焦，保证落点 tabindex=0、浏览器照常画焦点环。 */
  focusNode(nodeId: string): void;
  resolveKeyAction(nodeId: string, input: FileTreeKeyInput): FileTreeKeyAction | null;
}

const FILE_TREE_KEYBOARD_KEY: InjectionKey<FileTreeKeyboardContext> = Symbol('workspace-file-tree-keyboard');

function toKeyboardNode(node: WorkspaceNode): FileTreeKeyboardNode {
  return {
    id: node.id,
    parentId: node.parentId,
    isFolder: node.type === 'folder',
    isExpanded: node.isExpanded,
  };
}

/**
 * 文件树根组件调用：按界面上渲染的树（含搜索过滤）计算可见顺序，向每一行 TreeItem 提供同一份键盘上下文。
 * 停靠点必须在根上统一管理，不能让每个节点各自判断；根组件也用它决定哪一行不能随滚动卸载。
 */
export function provideFileTreeKeyboard(options: {
  treeElement: Ref<HTMLElement | null>;
  projectTree: Readonly<Ref<readonly WorkspaceNode[]>>;
  selectedNodeIds: Readonly<Ref<ReadonlySet<string>>>;
}): Pick<FileTreeKeyboardContext, 'rovingNodeId'> {
  const focusedNodeId = ref<string | null>(null);
  const visibleNodes = computed(() => flattenVisibleWorkspaceTree(options.projectTree.value).map(toKeyboardNode));
  const rovingNodeId = computed(() => resolveFileTreeRovingNodeId(
    visibleNodes.value,
    focusedNodeId.value,
    options.selectedNodeIds.value,
  ));

  const context: FileTreeKeyboardContext = {
    rovingNodeId,
    noteFocused(nodeId) {
      focusedNodeId.value = nodeId;
    },
    focusNode(nodeId) {
      focusedNodeId.value = nodeId;
      // 等 tabindex 更新后再聚焦；节点 id 来自工作区数据，用 CSS.escape 防止特殊字符破坏选择器。
      void nextTick(() => {
        const element = options.treeElement.value?.querySelector<HTMLElement>(
          `[role="treeitem"][data-node-id="${CSS.escape(nodeId)}"]`,
        );
        element?.focus();
        element?.scrollIntoView({ block: 'nearest' });
      });
    },
    resolveKeyAction(nodeId, input) {
      return resolveFileTreeKeyAction(nodeId, input, visibleNodes.value);
    },
  };
  provide(FILE_TREE_KEYBOARD_KEY, context);
  return context;
}

/** TreeItem 调用：读取根组件提供的键盘上下文。 */
export function useFileTreeKeyboardItem(): FileTreeKeyboardContext {
  const context = inject(FILE_TREE_KEYBOARD_KEY, null);
  if (!context) throw new Error('[FileTree] TreeItem 必须渲染在 FileTreeView 里');
  return context;
}

import type { DocumentTab } from '@/app/document-tabs';
import { resolveWorkspaceNodeDisplayName } from '@/domains/workspace/functions/resolveWorkspaceNodeDisplayName';
import { useWorkspaceTree } from '@/domains/workspace/tree';

/** 标签的显示名：文件树里的名字最新；文件树没有加载该文档时用打开时记下的名字。 */
export function useDocumentTabLabel(): (tab: DocumentTab) => string {
  const treeStore = useWorkspaceTree();
  return (tab) => {
    const node = treeStore.findNodeById(tab.id);
    if (node) return resolveWorkspaceNodeDisplayName(node, node.name);
    return tab.displayName ?? tab.id;
  };
}

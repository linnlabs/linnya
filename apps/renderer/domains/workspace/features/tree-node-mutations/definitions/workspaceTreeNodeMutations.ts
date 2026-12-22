import type { CitationHydrationData } from '@/shared/utils/citationHydration';
import type { WorkspaceNode, WorkspaceNodePatch } from '../../../definitions/workspaceTree';

export interface CreateWorkspaceTreeDocumentInput {
  readonly name: string;
  readonly parentId: string | null;
  readonly type?: string;
  /** 初始正文与引用来源，与节点一起落库；只用于 Markdown 文档。 */
  readonly markdown?: string;
  readonly citationHydration?: Readonly<Record<string, CitationHydrationData>>;
  /** 初始正文里 `conversation:/` 图片所属的对话。 */
  readonly imageConversationId?: string;
  /** 手动创建默认进入重命名；自动创建可以显式关闭。 */
  readonly requestRename?: boolean;
  /** 是否展示当前会话的 New 标记。 */
  readonly markAsNew?: boolean;
}

export interface CreatedWorkspaceTreeDocument {
  readonly documentId: string;
  /** 初始正文里没能带进文档的图片张数；全部带上时不出现。 */
  readonly omittedImageCount?: number;
}

export interface WorkspaceTreeNodeMutationDependencies {
  readonly patchNode: (node: WorkspaceNode, changes: WorkspaceNodePatch) => void;
  readonly findNodeById: (nodeId: string) => WorkspaceNode | null;
  readonly loadNodeChildren: (node: WorkspaceNode) => Promise<void>;
  readonly reloadActiveProjectTree: () => Promise<void>;
  readonly setRenameRequestNodeId: (nodeId: string | null) => void;
  readonly markNodeAsNew: (nodeId: string) => void;
}

export interface WorkspaceTreeNodeMutations {
  createFolder(args: { name: string; parentId: string | null }): Promise<string>;
  createDocument(args: CreateWorkspaceTreeDocumentInput): Promise<CreatedWorkspaceTreeDocument>;
  renameNode(nodeId: string, newName: string): Promise<void>;
  duplicateNode(nodeId: string): Promise<string>;
  deleteNode(nodeId: string, parentId: string | null): Promise<string[]>;
}


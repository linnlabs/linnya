import type { WorkspaceDocumentLifecycleNodePort } from '../definitions/workspaceDocumentLifecycle';

export interface CreateWorkspaceFolderParams {
  readonly workspace: Pick<WorkspaceDocumentLifecycleNodePort, 'createAvailableSiblingName'> & {
    readonly createFolder: (projectId: string, name: string, parentId: string | null) => string;
  };
  readonly projectId: string;
  readonly parentId: string | null;
  readonly name: string;
}

/**
 * 界面上“新建文件夹”的用例：和新建文档一样，同级已有同名节点时自动取下一个可用名（“未命名文件夹 (1)”，与文档同一条编号规则）。
 * 以前直接按默认名创建，用户保留默认名后再新建一次就撞上同级唯一约束，只看到“创建文件夹失败”。
 * 只给界面入口用；Agent 按路径补建父目录（ensureWorkspaceFileParentFolders）依赖原名，不能自动改名。
 */
export function createWorkspaceFolder(params: CreateWorkspaceFolderParams): { readonly folderId: string } {
  const name = params.workspace.createAvailableSiblingName({
    projectId: params.projectId,
    parentId: params.parentId,
    desiredName: params.name,
  });
  return { folderId: params.workspace.createFolder(params.projectId, name, params.parentId) };
}

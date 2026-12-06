import type { WorkspaceMutationPublisher } from 'src/features/workspace/definitions/workspaceMutationPublisher';

/**
 * 抽出要用到的工作区节点能力，由注册处用工作区服务实现。节点在调用方的写事务里创建；
 * 新节点的出现事件由工作区服务在事务提交、确认节点还在之后才发出。
 */
export interface ExtractionWorkspacePort {
  readonly listFolderIds: (projectId: string) => readonly string[];
  readonly createAvailableSiblingName: (params: {
    readonly projectId: string;
    readonly parentId: string | null;
    readonly desiredName: string;
  }) => string;
  readonly createMarkdownNode: (params: {
    readonly projectId: string;
    readonly parentId: string | null;
    readonly name: string;
  }) => string;
}

export interface ExtractionPorts {
  readonly workspace: ExtractionWorkspacePort;
  readonly publisher: WorkspaceMutationPublisher;
}

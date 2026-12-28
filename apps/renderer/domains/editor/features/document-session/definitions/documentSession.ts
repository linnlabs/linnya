import type { MarkdownRevisionSnapshot } from '@app/schemas';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';

export interface MarkdownBaselineLoadContext {
  /** 上次离开时停在的段落。只用来规划首批装入的正文，最终位置仍由阅读位置恢复。 */
  readonly initialBlockId?: string;
}

export interface MarkdownDocumentSessionPorts {
  readonly setDirty: (dirty: boolean) => void;
  readonly reportError: (error: unknown, operation: 'commit' | 'refresh') => void;
  readonly onOperationSucceeded?: (operation: 'commit' | 'refresh' | 'save') => void;
  readonly onSnapshotInstalled?: () => void;
  /** 用户改了评论：立即落库，不等自动保存的间隔。返回有没有存成；失败的提示由保存入口给出。 */
  readonly saveComments?: () => Promise<boolean>;
  /** 首次打开和切换文档时整篇安装。 */
  readonly loadBaseline?: (document: ProseMirrorNode, context: MarkdownBaselineLoadContext) => void;
  /** 同一会话的更新事务派发前调用，可附带视图状态（如段落数跨过门槛时切换虚拟化）。 */
  readonly prepareUpdate?: (transaction: Transaction) => void;
}

// 会话持有经正式 schema 校验的不可变正文，版本与修订随它一次推进，无需再留一份传输 JSON。
export interface MarkdownSessionSnapshot extends Pick<MarkdownRevisionSnapshot, 'versionNumber' | 'pendingRevisions'> {
  readonly baseline: ProseMirrorNode;
  readonly mutationId?: string;
}

export interface MarkdownDocumentSession {
  readonly documentId: string;
  readonly setDirty: (dirty: boolean) => void;
  readonly reportError: MarkdownDocumentSessionPorts['reportError'];
  readonly onOperationSucceeded?: MarkdownDocumentSessionPorts['onOperationSucceeded'];
  readonly onSnapshotInstalled: () => void;
  readonly saveComments?: () => Promise<boolean>;
  readonly loadBaseline: (document: ProseMirrorNode, context: MarkdownBaselineLoadContext) => void;
  readonly prepareUpdate: (transaction: Transaction) => void;
  snapshot: MarkdownSessionSnapshot | null;
  /** 写入失败可能发生在落库之后。下一次核对远端之前不能凭旧基线清除未保存标记。 */
  saveFailed?: boolean;
}

export interface ProgressDocumentNode {
  readonly projectId: string;
  readonly documentId: string;
  readonly title: string;
  readonly updatedAt: number;
}

export interface ProgressDocumentStore {
  /** 仍然有效的指定；给项目时只看它。 */
  list(projectId?: string): readonly ProgressDocumentNode[];
  /** 项目里的活动 Markdown 文档；不存在、已删除、属于别的项目或不是这种文档时为 null。 */
  findDocument(projectId: string, documentId: string): ProgressDocumentNode | null;
  write(projectId: string, documentId: string, at: number): void;
  clear(projectId: string): void;
}

/** 指定的文档不能用；原因可以直接给用户看。 */
export class ProgressDocumentUnavailableError extends Error {
  constructor() {
    super('进展文档须为当前项目中的 Markdown 文档，且未被删除。');
  }
}

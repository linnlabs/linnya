import type { CitationHydrationData } from '@/shared/utils/citationHydration';

export interface SaveWorkspaceMarkdownDocumentParams {
  readonly name: string;
  readonly markdown: string;
  /** 已接纳的引用来源快照，建文档时把 `[@ref]` 物化为正式 CitationNode。 */
  readonly citationHydration?: Readonly<Record<string, CitationHydrationData>>;
  /** 正文里 `conversation:/` 图片所属的对话；收不进来的图片由后端留成文字或链接。 */
  readonly imageConversationId?: string;
}

export interface SaveWorkspaceDocumentResult {
  success: boolean;
  documentId?: string;
  /** 没能带进文档的图片张数；全部带上时不出现。 */
  omittedImageCount?: number;
  error?: string;
}

export interface WorkspaceDocumentExportPort {
  saveMarkdownAsDocument(
    params: SaveWorkspaceMarkdownDocumentParams
  ): Promise<SaveWorkspaceDocumentResult>;
}

let registeredPort: WorkspaceDocumentExportPort | null = null;

export function registerWorkspaceDocumentExportPort(port: WorkspaceDocumentExportPort): void {
  registeredPort = port;
}

export function getWorkspaceDocumentExportPort(): WorkspaceDocumentExportPort {
  if (!registeredPort) {
    throw new Error('[workspaceDocumentExportPort] port has not been registered');
  }
  return registeredPort;
}

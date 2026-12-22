import type { CitationHydrationData } from '@/shared/utils/citationHydration';

export interface SaveWorkspaceMarkdownDocumentParams {
  readonly name: string;
  readonly markdown: string;
  /** 已接纳的引用来源快照，建文档时把 `[@ref]` 物化为正式 CitationNode。 */
  readonly citationHydration?: Readonly<Record<string, CitationHydrationData>>;
}

export interface SaveWorkspaceDocumentResult {
  success: boolean;
  documentId?: string;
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

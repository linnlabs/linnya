import type { CitationHydrationData } from '@/shared/utils/citationHydration';

export interface SaveWorkspaceMarkdownDocumentParams {
  readonly name: string;
  readonly markdown: string;
  /** 已接纳的引用来源快照，在导入 Markdown 时把 `[@ref]` 物化为正式 CitationNode。 */
  readonly citationHydration?: Readonly<Record<string, CitationHydrationData>>;
  /** 生成每个 CitationNode 实例 ID；省略时由导入链自动生成。 */
  readonly generateCitationId?: () => string;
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

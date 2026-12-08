import type {
  DocumentHistoryFailureCode,
  DocumentHistoryListResponse,
  DocumentHistoryRestoreResponse,
  DocumentVersionRestoreRequest,
  DocumentHistoryEntry,
} from '@app/schemas';

export interface HistoryPanelState {
  readonly phase: 'loading' | 'ready' | 'restoring' | 'closed';
  readonly recent: readonly DocumentHistoryEntry[];
  readonly earlier: readonly DocumentHistoryEntry[];
  readonly selectedId: string | null;
  readonly error: DocumentHistoryFailureCode | null;
  readonly restored: boolean;
}
export interface HistoryPanelPort {
  list(documentId: string): Promise<DocumentHistoryListResponse>;
  restore(request: DocumentVersionRestoreRequest): Promise<DocumentHistoryRestoreResponse>;
}

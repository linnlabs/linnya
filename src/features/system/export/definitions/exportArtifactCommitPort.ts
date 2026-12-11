import type {
  ExportArtifactCommitRequest,
  ExportArtifactCommitResult,
  ExportArtifactStreamRequest,
} from '@linnya/plugin-host-contract/backend/exportArtifact';

export interface ExportArtifactCommitPort {
  commitStream(request: ExportArtifactStreamRequest): Promise<ExportArtifactCommitResult>;
  commit(request: ExportArtifactCommitRequest): Promise<ExportArtifactCommitResult>;
}

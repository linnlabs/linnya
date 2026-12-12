export type {
  ExportArtifactCommitRequest,
  ExportArtifactCommitResult,
  ExportArtifactDescriptor,
  ExportArtifactTarget,
} from '../exportArtifact';

import type { ExportArtifactCommitRequest, ExportArtifactCommitResult } from '../exportArtifact';

export declare function commitExportArtifact(
  request: ExportArtifactCommitRequest
): Promise<ExportArtifactCommitResult>;

/** 向同一个已授权目标分块提交，生产方只持有当前页的字节。 */
export interface ExportArtifactStreamRequest extends Omit<ExportArtifactCommitRequest, 'bytes'> {
  readonly chunks: AsyncIterable<Uint8Array>;
  readonly signal?: AbortSignal;
}
export declare function commitExportArtifactStream(
  request: ExportArtifactStreamRequest
): Promise<ExportArtifactCommitResult>;

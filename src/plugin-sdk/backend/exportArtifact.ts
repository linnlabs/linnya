import type {
  ExportArtifactCommitRequest,
  ExportArtifactCommitResult,
  ExportArtifactStreamRequest,
} from '@linnya/plugin-host-contract/backend/exportArtifact';
import type { ExportArtifactCommitPort } from '../../features/system/export/definitions/exportArtifactCommitPort';

let exportArtifactCommitPort: ExportArtifactCommitPort | null = null;

/** App Server 安装写入端，插件使用同一份保存授权提交字节或字节流。 */
export function registerExportArtifactCommitPort(port: ExportArtifactCommitPort): void {
  exportArtifactCommitPort = port;
}

/** 后端插件只能提交 bytes 到 Renderer 已授权的一次性目标。 */
export function commitExportArtifact(
  request: ExportArtifactCommitRequest
): Promise<ExportArtifactCommitResult> {
  return requireCommitPort().commit(request);
}

export function commitExportArtifactStream(
  request: ExportArtifactStreamRequest
): Promise<ExportArtifactCommitResult> {
  return requireCommitPort().commitStream(request);
}

function requireCommitPort(): ExportArtifactCommitPort {
  if (!exportArtifactCommitPort)
    throw new Error('Export artifact commit port 尚未由 App Server composition 安装');
  return exportArtifactCommitPort;
}

export type {
  ExportArtifactCommitRequest,
  ExportArtifactCommitResult,
  ExportArtifactStreamRequest,
} from '@linnya/plugin-host-contract/backend/exportArtifact';

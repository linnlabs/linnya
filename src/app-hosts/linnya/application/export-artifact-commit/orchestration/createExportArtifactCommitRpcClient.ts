import { withStagedExport } from '../functions/stagedExportArtifact';
import type { ExportArtifactCommitPort } from '../../../../../features/system/export/definitions/exportArtifactCommitPort';
import type { DesktopCapabilityMailboxRpcClientPort } from '../../../desktop-capabilities';
import {
  EXPORT_ARTIFACT_COMMIT_MAILBOX_CHANNEL,
  EXPORT_ARTIFACT_COMMIT_RPC_METHOD,
} from '../definitions/exportArtifactCommitRpc';
import { parseExportArtifactCommitMailboxResult } from '../functions/exportArtifactCommitRpcCodec';

export function createExportArtifactCommitRpcClient(
  mailbox: DesktopCapabilityMailboxRpcClientPort,
  mailboxRoot: string
): ExportArtifactCommitPort {
  async function submit(payload: unknown, signal?: AbortSignal) {
    const result = await mailbox.invoke(
      EXPORT_ARTIFACT_COMMIT_RPC_METHOD,
      EXPORT_ARTIFACT_COMMIT_MAILBOX_CHANNEL,
      [payload],
      { signal }
    );
    return parseExportArtifactCommitMailboxResult(result);
  }
  const port: ExportArtifactCommitPort = {
    commit: request => submit(request),
    commitStream: request =>
      withStagedExport(mailboxRoot, request, stage =>
        submit(
          {
            pluginId: request.pluginId,
            targetToken: request.targetToken,
            extension: request.extension,
            mediaType: request.mediaType,
            stage,
          },
          request.signal
        )
      ),
  };
  return Object.freeze(port);
}

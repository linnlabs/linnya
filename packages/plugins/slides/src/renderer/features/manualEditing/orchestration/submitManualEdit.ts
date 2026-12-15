import { SlidesIpcError } from '@plugin/slides/shared/ipc';
import type {
  SlidesManualEditCommandResult,
  SlidesManualEditCommandOperation,
} from '@plugin/slides/shared/authoringEditing';
import type { SlidesDocumentBuildState } from '@plugin/slides/shared/documentSource';
import { createManualEditCommand } from '../functions/createManualEditCommand';

import type { SubmitManualEditPorts, SubmitManualEditOutcome } from '../definitions/manualEditSubmission';

export async function submitManualEdit(input: {
  readonly documentId: string;
  readonly buildState: SlidesDocumentBuildState | null;
  readonly renderVersion: number | null;
  readonly operation: SlidesManualEditCommandOperation;
}, ports: SubmitManualEditPorts): Promise<SubmitManualEditOutcome> {
  if (!input.buildState || input.renderVersion === null) {
    return { status: 'snapshot_unavailable' };
  }
  const command = createManualEditCommand({
    commandId: ports.createCommandId(),
    documentId: input.documentId,
    buildState: input.buildState,
    renderVersion: input.renderVersion,
    operation: input.operation,
  });
  if (!command) return { status: 'snapshot_unavailable' };
  ports.trace?.begin(command);

  let result: SlidesManualEditCommandResult;
  try {
    result = await ports.submit(command);
  } catch (error) {
    // 只有 Host 报告 delivery_unknown 时不能证明后台未写入，沿用同一 commandId 确认一次，由后端 receipt 收口；
    // 后台明确返回的 application 失败或本地校验错误不重试。
    if (!(error instanceof SlidesIpcError) || error.failureKind !== 'delivery_unknown') {
      ports.trace?.recordTransportFailure(command.commandId);
      throw error;
    }
    ports.trace?.recordTransportRetry(command.commandId);
    try {
      result = await ports.submit(command);
    } catch (error) {
      ports.trace?.recordTransportFailure(command.commandId);
      throw error;
    }
  }
  ports.trace?.recordResponse(result);
  return result;
}

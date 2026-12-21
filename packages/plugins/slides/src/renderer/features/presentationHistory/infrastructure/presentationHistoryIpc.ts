import { invokeRendererPluginIpc } from '@plugin/renderer/pluginIpcClient';
import { SlidesHistoryPreviewSchema, parseSlidesCommand } from '@plugin/slides/shared/ipcCommands';
import { SLIDES_IPC, SlidesIpcError, SLIDES_PLUGIN_ID } from '@plugin/slides/shared/ipc';
import type { PresentationRenderModel } from '@plugin/slides/shared/renderModel';
import type { PresentationVersionComparison } from '@plugin/slides/shared/presentationVersionComparison';

interface HistoryVersionTarget {
  readonly documentId: string;
  readonly versionId: string;
}

async function readHistory<T>(
  channel: typeof SLIDES_IPC.historyPreview | typeof SLIDES_IPC.historyCompare,
  target: HistoryVersionTarget,
): Promise<T> {
  const response = await invokeRendererPluginIpc<T>(
    SLIDES_PLUGIN_ID,
    channel,
    parseSlidesCommand(SlidesHistoryPreviewSchema, target),
  );
  if (!response.success) {
    throw new SlidesIpcError(response.error, {
      failureKind: response.failureKind,
      ...(response.userMessage ? { userMessage: response.userMessage } : {}),
    });
  }
  return response.data;
}

export const presentationHistoryIpc = {
  preview: (target: HistoryVersionTarget) => readHistory<PresentationRenderModel>(SLIDES_IPC.historyPreview, target),
  /** 只有一个版本时为 null。 */
  compare: (target: HistoryVersionTarget) =>
    readHistory<PresentationVersionComparison | null>(SLIDES_IPC.historyCompare, target),
};

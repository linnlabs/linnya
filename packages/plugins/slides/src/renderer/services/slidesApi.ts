import { isRecord } from '@plugin/slides/shared/valueRecord';
import { parseSlidesCommand } from '@plugin/slides/shared/ipcCommands';
import {
  SlidesManualEditCommandSchema,
  SlidesCopyObjectsSchema,
  SlidesImportImageSchema,
  SlidesSourceSlicesSchema,
  SlidesTemplateImportSchema,
  SlidesApprovedPaletteSchema,
  SlidesNodePayloadSchema,
} from '@plugin/slides/shared/ipcCommands';
import {
  SlidesImportedImageSchema,
  type SlidesImportedImage,
} from '@plugin/slides/shared/authoringEditing';
import type {
  SlidesInsertedObject,
  SlidesAuthoringEditRef,
} from '@plugin/slides/shared/authoringEditing';
/**
 * Slides API 服务
 *
 * 人工编辑、导出和工具查询的 IPC 出口；一致快照读取由 documentRuntime 拥有。
 */

import { invokeRendererPluginIpc } from '@plugin/renderer/pluginIpcClient';
import { onRendererPluginPush } from '@plugin/renderer/pluginPushClient';
import { logSlidesVerbose } from '../shared/diagnosticLogging';
import {
  SLIDES_IPC,
  SlidesIpcError,
  SLIDES_PLUGIN_ID,
  SLIDES_PUSH_EVENTS,
  type OperationResult,
  type SlidesIpcChannel,
} from '@plugin/slides/shared/ipc';
import type {
  SlidesManualEditCommand,
  SlidesManualEditHistoryStatus,
  SlidesManualEditCommandResult,
} from '@plugin/slides/shared/authoringEditing';
import type {
  PresentationImageExportProgress,
  PresentationExportRequest,
  PresentationExportResult,
} from '@plugin/slides/shared/presentationExport';
import { parsePresentationImageExportProgress } from '@plugin/slides/shared/presentationExport';
import type {
  DeckPreview,
  PresentationInfo,
  PptSourceSliceTargetInput,
  PptSourceSlicesOutput,
  TemplateSummary,
  TemplateSpec,
} from '../types/api';


function unwrapSlidesIpcResult<T>(result: OperationResult<T>, channel: SlidesIpcChannel): T {
  if (!result.success) {
    throw new SlidesIpcError(result.error, result.code ?? 'transport', result.retryable === true);
  }
  if (result.data === undefined) {
    throw new Error(`[slidesApi] ${channel} returned no data.`);
  }
  return result.data;
}

async function invokeSlidesIpc<T>(channel: SlidesIpcChannel, payload: unknown): Promise<T> {
  const startedAt = performance.now();
  const result = await invokeRendererPluginIpc<T>(SLIDES_PLUGIN_ID, channel, payload);
  logSlidesVerbose('Ipc', 'request completed', {
    channel,
    elapsedMs: performance.now() - startedAt,
    success: result.success,
  });
  return unwrapSlidesIpcResult(result, channel);
}

function readPresentationExportResult(value: unknown): PresentationExportResult {
  if (!isRecord(value)) {
    throw new Error('[slidesApi] slides:export returned invalid data.');
  }
  if (value.format !== 'pptx' && value.format !== 'images' && value.format !== 'pdf') {
    throw new Error('[slidesApi] slides:export returned invalid format.');
  }
  if (typeof value.fileName !== 'string' || value.fileName.length === 0) {
    throw new Error('[slidesApi] slides:export returned invalid fileName.');
  }
  if (typeof value.byteLength !== 'number' || !Number.isFinite(value.byteLength)) {
    throw new Error('[slidesApi] slides:export returned invalid byteLength.');
  }
  return {
    format: value.format,
    fileName: value.fileName,
    byteLength: value.byteLength,
  };
}

export const slidesApi = {
  recordApprovedPalette(paletteId: string): Promise<boolean> {
    return invokeSlidesIpc<boolean>(
      SLIDES_IPC.recordApprovedPalette,
      parseSlidesCommand(SlidesApprovedPaletteSchema, { paletteId }),
    );
  },

  copyObjects(
    documentId: string,
    revisionId: string,
    targets: readonly SlidesAuthoringEditRef[]
  ): Promise<readonly SlidesInsertedObject[]> {
    return invokeSlidesIpc(
      SLIDES_IPC.copyObjects,
      parseSlidesCommand(SlidesCopyObjectsSchema, { documentId, revisionId, targets })
    );
  },
  async importImage(documentId: string, bytes: ArrayBuffer): Promise<SlidesImportedImage> {
    return SlidesImportedImageSchema.parse(
      await invokeSlidesIpc<unknown>(
        SLIDES_IPC.importImage,
        parseSlidesCommand(SlidesImportImageSchema, { documentId, bytes })
      )
    );
  },
  /** 引用目录可查询未打开的文稿摘要；正式画布加载使用 documentRuntime 的一致快照。 */
  async getDeckPreview(nodeId: string): Promise<DeckPreview> {
    return invokeSlidesIpc<DeckPreview>(
      SLIDES_IPC.preview,
      parseSlidesCommand(SlidesNodePayloadSchema, { nodeId })
    );
  },

  async readManualEditHistory(nodeId: string): Promise<SlidesManualEditHistoryStatus> {
    return invokeSlidesIpc<SlidesManualEditHistoryStatus>(
      SLIDES_IPC.manualEditHistory,
      parseSlidesCommand(SlidesNodePayloadSchema, { nodeId })
    );
  },

  /** 基于当前 revision 快照提交一次文本或位置人工编辑。 */
  async submitManualEdit(command: SlidesManualEditCommand): Promise<SlidesManualEditCommandResult> {
    return invokeSlidesIpc<SlidesManualEditCommandResult>(
      SLIDES_IPC.manualEdit,
      parseSlidesCommand(SlidesManualEditCommandSchema, command)
    );
  },

  /** 解析 PPTX 结构（inspect） */
  async inspect(nodeId: string): Promise<PresentationInfo> {
    return invokeSlidesIpc<PresentationInfo>(
      SLIDES_IPC.inspect,
      parseSlidesCommand(SlidesNodePayloadSchema, { nodeId })
    );
  },

  async readSourceSlicesForAiEdit(input: {
    nodeId: string;
    conversationId: string;
    targets: PptSourceSliceTargetInput[];
  }): Promise<PptSourceSlicesOutput> {
    return invokeSlidesIpc<PptSourceSlicesOutput>(
      SLIDES_IPC.sourceSlices,
      parseSlidesCommand(SlidesSourceSlicesSchema, input)
    );
  },

  /** Backend 直接把 artifact 写入 Host target；renderer 不再接收完整 bytes。 */
  async exportPresentation(request: PresentationExportRequest): Promise<PresentationExportResult> {
    return readPresentationExportResult(await invokeSlidesIpc<unknown>(SLIDES_IPC.export, request));
  },

  onPresentationImageExportProgress(
    callback: (progress: PresentationImageExportProgress) => void
  ): () => void {
    return onRendererPluginPush(SLIDES_PLUGIN_ID, SLIDES_PUSH_EVENTS.imageExportProgress, payload =>
      callback(parsePresentationImageExportProgress(payload))
    );
  },

  /** 列出所有模板 */
  async listTemplates(): Promise<TemplateSummary[]> {
    return invokeSlidesIpc<TemplateSummary[]>(SLIDES_IPC.templatesList, {});
  },

  /** 导入模板（通过 plugin IPC 传输 ArrayBuffer） */
  async importTemplate(file: File, name: string, description?: string): Promise<TemplateSpec> {
    return invokeSlidesIpc<TemplateSpec>(
      SLIDES_IPC.templateImport,
      parseSlidesCommand(SlidesTemplateImportSchema, {
        fileName: file.name,
        name,
        ...(description ? { description } : {}),
        buffer: await file.arrayBuffer(),
      })
    );
  },
};

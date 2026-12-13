import { parseSlidesCommand } from '@plugin/slides/shared/ipcCommands';
import {
  SlidesApprovedPaletteSchema,
  SlidesHistoryPreviewSchema,
  SlidesCopyObjectsSchema,
  SlidesImportImageSchema,
} from '@plugin/slides/shared/ipcCommands';
import { SlidesIpcError } from '@plugin/slides/shared/ipc';
import type {
  SlidesInsertedObject,
  SlidesImportedImage,
} from '@plugin/slides/shared/authoringEditing';
import {
  ViewReadRequestSchema,
  type ViewReadRequest,
  type ViewReadResponse,
} from '@plugin/slides/shared/presentationViewSnapshot';
import type {
  DeckPreview,
  PresentationInfo,
  PresentationRenderModel,
  SlidesSourceSliceTargetInput,
  SlidesSourceSlicesOutput,
  SlidesDocumentBuildState,
  TemplateSpec,
  TemplateSummary,
  PresentationExportRequest,
  PresentationExportResult,
  SlidesManualEditCommand,
  SlidesManualEditHistoryStatus,
  SlidesManualEditCommandResult,
} from '@plugin/slides/shared';
import * as z from 'zod';
import type { BackendPluginDocumentChangeRecorder } from '@plugin/backend/documentChange';
import {
  readBackendPluginRendererContext,
  type BackendPluginRendererContext,
} from '@plugin/backend/pluginIpcRuntime';
import {
  parseSlidesNodePayload,
  parseSlidesManualEditPayload,
  parsePresentationExportRequest,
  parseSlidesSourceSlicesPayload,
  parseSlidesTemplateImportPayload,
  readSlidesIpcErrorMessage,
  SLIDES_IPC,
  SLIDES_IPC_CHANNELS,
  SLIDES_PLUGIN_ID,
  type OperationResult,
  type SlidesIpcChannel,
} from './contracts';

export interface SlidesSourceSlicesForAiEditInput {
  readonly presentationId: string;
  readonly conversationId: string;
  readonly targets: SlidesSourceSliceTargetInput[];
}

export interface SlidesIpcCoordinatorPort {
  copyObjects(input: {
    documentId: string;
    revisionId: string;
    targets: readonly { slideKey: string; editKey: string }[];
  }): Promise<readonly SlidesInsertedObject[]>;
  importImage(documentId: string, bytes: Uint8Array): Promise<SlidesImportedImage>;
  readViewSnapshot(request: ViewReadRequest): Promise<ViewReadResponse>;
  readonly history?: {
    preview(documentId: string, versionId: string): Promise<PresentationRenderModel>;
  };
  readSourceSlicesForAiEdit(
    input: SlidesSourceSlicesForAiEditInput
  ): Promise<SlidesSourceSlicesOutput>;
  inspect(nodeId: string): Promise<PresentationInfo>;
  getPreview(nodeId: string): Promise<DeckPreview>;
  getDocumentBuildState(nodeId: string): Promise<SlidesDocumentBuildState>;
  getRenderModel(nodeId: string): Promise<PresentationRenderModel>;
  listTemplates(): Promise<TemplateSummary[]>;
  importTemplate(buffer: Buffer, name: string, description?: string): Promise<TemplateSpec>;
  exportPresentation(request: PresentationExportRequest): Promise<PresentationExportResult>;
  readManualEditHistory(documentId: string): Promise<SlidesManualEditHistoryStatus>;
  submitManualEdit(
    command: SlidesManualEditCommand,
    recordDocumentChange?: BackendPluginDocumentChangeRecorder,
  ): Promise<SlidesManualEditCommandResult>;
}

/** context 是 Host 为这次界面请求建立的本地上下文；单元测试直接调用分发器时没有。 */
export type SlidesIpcDataHandler<T> = (
  payload: unknown,
  context: BackendPluginRendererContext | undefined,
) => Promise<T> | T;

export type SlidesBackendIpcHandler = (
  event: unknown,
  payload: unknown
) => Promise<unknown> | unknown;

export type SlidesBackendIpcRegistrar = (
  pluginId: string,
  channel: string,
  handler: SlidesBackendIpcHandler
) => void;

export type SlidesIpcCoordinatorProvider = () => SlidesIpcCoordinatorPort;

function toOperationResult<T>(data: T): OperationResult<T> {
  return { success: true, data };
}

function registerSlidesResultHandler<T>(
  registerBackendPluginIpcHandler: SlidesBackendIpcRegistrar,
  channel: SlidesIpcChannel,
  handler: SlidesIpcDataHandler<T>
): void {
  registerBackendPluginIpcHandler(
    SLIDES_PLUGIN_ID,
    channel,
    async (event, payload): Promise<OperationResult<T>> => {
      try {
        return toOperationResult(await handler(payload, readBackendPluginRendererContext(event)));
      } catch (error) {
        return {
          success: false,
          error: readSlidesIpcErrorMessage(error),
          code:
            error instanceof SlidesIpcError
              ? error.code
              : error instanceof z.ZodError
                ? 'validation'
                : 'internal',
          retryable: error instanceof SlidesIpcError && error.retryable,
        };
      }
    }
  );
}

export function registerSlidesIpcHandlersForCoordinatorProvider(
  readCoordinator: SlidesIpcCoordinatorProvider,
  registerBackendPluginIpcHandler: SlidesBackendIpcRegistrar,
  recordApprovedPalette: (paletteId: string) => boolean,
): void {
  registerSlidesResultHandler(registerBackendPluginIpcHandler, SLIDES_IPC.recordApprovedPalette, payload => {
    const { paletteId } = parseSlidesCommand(SlidesApprovedPaletteSchema, payload);
    return recordApprovedPalette(paletteId);
  });

  registerSlidesResultHandler(
    registerBackendPluginIpcHandler,
    'slides:history-preview',
    async payload => {
      const request = parseSlidesCommand(SlidesHistoryPreviewSchema, payload);
      const history = readCoordinator().history;
      if (!history) throw new Error('Slides history is unavailable');
      return history.preview(request.documentId, request.versionId);
    }
  );
  registerSlidesResultHandler(
    registerBackendPluginIpcHandler,
    'slides:source-slices',
    async payload => {
      const parsed = parseSlidesSourceSlicesPayload(payload);
      return readCoordinator().readSourceSlicesForAiEdit({
        presentationId: parsed.nodeId,
        conversationId: parsed.conversationId,
        targets: parsed.targets,
      });
    }
  );

  registerSlidesResultHandler(registerBackendPluginIpcHandler, 'slides:inspect', async payload => {
    const { nodeId } = parseSlidesNodePayload(payload, 'slides:inspect');
    return readCoordinator().inspect(nodeId);
  });

  registerSlidesResultHandler(registerBackendPluginIpcHandler, 'slides:preview', async payload => {
    const { nodeId } = parseSlidesNodePayload(payload, 'slides:preview');
    return readCoordinator().getPreview(nodeId);
  });

  registerSlidesResultHandler(
    registerBackendPluginIpcHandler,
    'slides:build-state',
    async payload => {
      const { nodeId } = parseSlidesNodePayload(payload, 'slides:build-state');
      return readCoordinator().getDocumentBuildState(nodeId);
    }
  );

  registerSlidesResultHandler(
    registerBackendPluginIpcHandler,
    'slides:render-model',
    async payload => {
      const { nodeId } = parseSlidesNodePayload(payload, 'slides:render-model');
      return readCoordinator().getRenderModel(nodeId);
    }
  );

  registerSlidesResultHandler(registerBackendPluginIpcHandler, 'slides:view-snapshot', payload =>
    readCoordinator().readViewSnapshot(ViewReadRequestSchema.parse(payload))
  );

  registerSlidesResultHandler(registerBackendPluginIpcHandler, 'slides:copy-objects', payload => {
    const input = parseSlidesCommand(SlidesCopyObjectsSchema, payload);
    return readCoordinator().copyObjects(input);
  });

  registerSlidesResultHandler(
    registerBackendPluginIpcHandler,
    'slides:import-image',
    async payload => {
      const input = parseSlidesCommand(SlidesImportImageSchema, payload);
      return readCoordinator().importImage(input.documentId, input.bytes);
    }
  );

  registerSlidesResultHandler(
    registerBackendPluginIpcHandler,
    'slides:manual-edit-history',
    payload => {
      const { nodeId } = parseSlidesNodePayload(payload, 'slides:manual-edit-history');
      return readCoordinator().readManualEditHistory(nodeId);
    }
  );

  registerSlidesResultHandler(
    registerBackendPluginIpcHandler,
    'slides:manual-edit',
    async (payload, context) => {
      // 人工编辑、撤销与重做都由用户在界面里发起：执行者由 Host 绑定为用户，随提交事务登记这一版。
      return readCoordinator().submitManualEdit(
        parseSlidesManualEditPayload(payload),
        context?.recordDocumentChange,
      );
    }
  );

  registerSlidesResultHandler(
    registerBackendPluginIpcHandler,
    'slides:templates-list',
    async () => {
      return readCoordinator().listTemplates();
    }
  );

  registerSlidesResultHandler(
    registerBackendPluginIpcHandler,
    'slides:template-import',
    async payload => {
      const parsed = parseSlidesTemplateImportPayload(payload);
      return readCoordinator().importTemplate(parsed.buffer, parsed.name, parsed.description);
    }
  );

  registerSlidesResultHandler(registerBackendPluginIpcHandler, 'slides:export', async payload => {
    return readCoordinator().exportPresentation(parsePresentationExportRequest(payload));
  });
}

export { SLIDES_IPC_CHANNELS };

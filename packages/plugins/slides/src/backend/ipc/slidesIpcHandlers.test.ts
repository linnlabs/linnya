import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { PluginDocumentImageAssetError } from '@plugin/backend/documentImageAsset';
import type {
  DeckPreview,
  PresentationInfo,
  PresentationRenderModel,
  SlidesSourceSlicesOutput,
  TemplateSpec,
  TemplateSummary,
} from '@plugin/slides/shared';
import { CodegenPresentationError } from '../codegen/CodegenPresentationError';
import { PresentationExportWriteError } from '../features/presentationExport/definitions/presentationExportErrors';
import {
  PresentationCopyDocumentChangedError,
  PresentationCopyUnsupportedTargetError,
  PresentationImageImportUnavailableError,
} from '../features/presentationManualEditing/definitions/presentationObjectTransferErrors';
import { SlidesPageRasterizationError } from '../features/presentationPageRasterization/definitions/presentationPageRasterization';
import {
  PresentationNotFoundError,
  PresentationUnresolvedDraftError,
} from '../persistence/definitions/presentationRepository';
import {
  registerSlidesIpcHandlersForCoordinatorProvider,
  SLIDES_IPC_CHANNELS,
  SLIDES_PLUGIN_ID,
  type SlidesBackendIpcRegistrar,
  type SlidesIpcCoordinatorPort,
} from './index';

type CapturedIpcHandler = (event: unknown, payload: unknown) => Promise<unknown> | unknown;

// 界面请求的执行者上下文由 Host 挂在 IPC event 上，插件合同只开放读取；这里按 event 返回测试给的上下文。
const rendererContexts = vi.hoisted(() => new Map<unknown, import('@plugin/backend/pluginIpcRuntime').BackendPluginRendererContext>());
vi.mock('@plugin/backend/pluginIpcRuntime', async importOriginal => ({
  ...await importOriginal<typeof import('@plugin/backend/pluginIpcRuntime')>(),
  readBackendPluginRendererContext: (event: unknown) => rendererContexts.get(event),
}));

interface CapturedIpcRegistration {
  readonly pluginId: string;
  readonly channel: string;
  readonly handler: CapturedIpcHandler;
}

const registrations: CapturedIpcRegistration[] = [];
const registerBackendPluginIpcHandler: Mock<SlidesBackendIpcRegistrar> = vi.fn(
  (pluginId, channel, handler) => {
    registrations.push({ pluginId, channel, handler });
  },
);

const preview: DeckPreview = {
  nodeId: 'presentation-1',
  versionNumber: 1,
  title: 'Deck',
  slideSize: { width: 10, height: 5.625 },
  slides: [],
  theme: {
    colors: {},
    fonts: { major: 'Arial', minor: 'Arial' },
  },
  warnings: [],
};

const presentationInfo: PresentationInfo = {
  slideCount: 0,
  slideSize: { width: 10, height: 5.625 },
  slides: [],
  theme: {
    colors: {},
    fonts: { major: 'Arial', minor: 'Arial' },
  },
  masters: [],
};

const renderModel: PresentationRenderModel = {
  presentationId: 'presentation-1',
  title: 'Deck',
  version: 1,
  sourceKind: 'generated',
  slideSize: { width: 10, height: 5.625, unit: 'in' },
  slides: [],
  capabilities: {
    hasSemanticRender: true,
    hasReferencePreview: false,
    hasHitTest: true,
    hasSelection: true,
  },
};

const sourceSlices: SlidesSourceSlicesOutput = {
  presentationId: 'presentation-1',
  title: 'Deck',
  versionId: 'version-1',
  sourceOrigin: 'compiled',
  sourceKey: 'deck.js',
  totalLines: 10,
  slices: [],
};

const template: TemplateSpec = {
  id: 'template-1',
  name: 'Template',
  theme: {},
  layouts: [],
  masters: [],
};

const templateSummary: TemplateSummary = {
  id: 'template-1',
  name: 'Template',
  usageCount: 0,
  createdAt: 1,
};

function makeCoordinator(): SlidesIpcCoordinatorPort {
  return {
    readViewSnapshot: vi.fn(async () => { throw new Error('Snapshot read is outside this handler fixture'); }),
    importImage: vi.fn(async () => ({ assetId: 'owned-image', width: 640, height: 480 })),
    copyObjects: vi.fn(async () => []),
    readManualEditHistory: vi.fn(async () => ({ revisionId: 'version-1', undoDepth: 0, redoDepth: 0 })),
    readSourceSlicesForAiEdit: vi.fn(async () => sourceSlices),
    inspect: vi.fn(async () => presentationInfo),
    getPreview: vi.fn(async () => preview),
    getDocumentBuildState: vi.fn<SlidesIpcCoordinatorPort['getDocumentBuildState']>(async () => ({
      state: 'ready',
      presentationId: 'presentation-1',
      versionId: 'version-1',
      versionNumber: 1,
      sourceHash: 'a'.repeat(64),
    })),
    getRenderModel: vi.fn(async () => renderModel),
    submitManualEdit: vi.fn<SlidesIpcCoordinatorPort['submitManualEdit']>(async command => ({
      status: 'committed',
      commandId: command.commandId,
      documentId: command.documentId,
      revisionId: 'version-2',
      revision: 2, history: { revisionId: 'version-2', undoDepth: 1, redoDepth: 0 },
    })),
    listTemplates: vi.fn(async () => [templateSummary]),
    importTemplate: vi.fn(async () => template),
    exportPresentation: vi.fn<SlidesIpcCoordinatorPort['exportPresentation']>(async request => ({
      format: request.format,
      fileName: 'deck.pptx',
      byteLength: 3,
    })),
  };
}

function readHandler(channel: string): CapturedIpcHandler {
  const registration = registrations.find((item) => item.channel === channel);
  if (!registration) {
    throw new Error(`Missing test registration for ${channel}`);
  }
  return registration.handler;
}

async function invokeRegisteredHandler(channel: string, payload: unknown, event?: object): Promise<unknown> {
  return await readHandler(channel)(event, payload);
}

function registerTestHandlers(coordinator: SlidesIpcCoordinatorPort) {
  const recordApprovedPalette = vi.fn(() => true);
  registerSlidesIpcHandlersForCoordinatorProvider(() => coordinator, registerBackendPluginIpcHandler, recordApprovedPalette);
  return recordApprovedPalette;
}

describe('slides IPC handlers', () => {
  beforeEach(() => {
    registrations.length = 0;
    registerBackendPluginIpcHandler.mockClear();
  });

  it('registers all declared Slides IPC channels under the Slides plugin id', () => {
    const coordinator = makeCoordinator();

    registerTestHandlers(coordinator);

    expect(registrations.map((item) => item.pluginId))
      .toEqual(SLIDES_IPC_CHANNELS.map(() => SLIDES_PLUGIN_ID));
    expect(registrations.map((item) => item.channel)).toEqual([...SLIDES_IPC_CHANNELS]);
  });

  it('只接纳计划卡的单套编号，不能指定工作区或自行提交配色组合', async () => {
    const record = registerTestHandlers(makeCoordinator());
    for (const payload of [{}, { paletteId: ' ' }, { paletteId: 'pl0000-1', workspace: 'other' }]) {
      const response = await invokeRegisteredHandler('slides:record-approved-palette', payload);
      expect(response).toMatchObject({ success: false });
      expect(response).not.toHaveProperty('userMessage');
      expect(response).not.toHaveProperty('code');
      expect(response).not.toHaveProperty('retryable');
    }
    expect(record).not.toHaveBeenCalled();
  });

  it('does not register a direct PPTX document import handler', () => {
    const coordinator = makeCoordinator();

    registerTestHandlers(coordinator);

    const channels = registrations.map((item) => item.channel);
    expect(channels).toContain('slides:template-import');
    expect(channels).not.toContain('slides:import');
    expect(channels).not.toContain('slides:pptx-import');
    expect(channels).not.toContain('slides:generate');
    expect(channels).not.toContain('slides:patch');
  });

  it('returns OperationResult failures for invalid payloads without calling coordinator logic', async () => {
    const coordinator = makeCoordinator();
    registerTestHandlers(coordinator);

    await expect(invokeRegisteredHandler('slides:source-slices', {
      nodeId: 'presentation-1',
      conversationId: 'conversation-1',
      targets: [],
    })).resolves.toEqual({
      success: false,
      error: '请求参数无效：targets',
    });
    expect(coordinator.readSourceSlicesForAiEdit).not.toHaveBeenCalled();
  });

  it('adopts exact binary image bytes once and rejects the retired base64 payload before adoption', async () => {
    const coordinator = makeCoordinator();
    registerTestHandlers(coordinator);
    const bytes = Uint8Array.from([10, 20, 30]);
    await expect(invokeRegisteredHandler('slides:import-image', {
      documentId: 'presentation-1', bytes: bytes.buffer,
    })).resolves.toMatchObject({ success: true, data: { assetId: 'owned-image' } });
    expect(coordinator.importImage).toHaveBeenCalledExactlyOnceWith('presentation-1', bytes);
    const rejected = await invokeRegisteredHandler('slides:import-image', {
      documentId: 'presentation-1', base64: 'ChQe',
    });
    expect(rejected).toMatchObject({ success: false });
    expect(rejected).not.toHaveProperty('userMessage');
    expect(coordinator.importImage).toHaveBeenCalledTimes(1);
  });

  it('attaches stable userMessage keys only for actionable failures and keeps raw text in diagnostic', async () => {
    const coordinator = makeCoordinator();
    registerTestHandlers(coordinator);

    vi.mocked(coordinator.importImage).mockRejectedValueOnce(new PluginDocumentImageAssetError('invalid_media'));
    await expect(invokeRegisteredHandler('slides:import-image', {
      documentId: 'presentation-1', bytes: Uint8Array.from([1, 2, 3]).buffer,
    })).resolves.toEqual({
      success: false,
      error: 'Plugin document image asset failed: invalid_media',
      userMessage: {
        key: 'slides.backendError.imageInvalidFormat',
        diagnostic: 'Plugin document image asset failed: invalid_media',
      },
    });

    vi.mocked(coordinator.importImage).mockRejectedValueOnce(new PluginDocumentImageAssetError('media_limit_exceeded'));
    await expect(invokeRegisteredHandler('slides:import-image', {
      documentId: 'presentation-1', bytes: Uint8Array.from([1, 2, 3]).buffer,
    })).resolves.toMatchObject({
      success: false,
      userMessage: { key: 'slides.backendError.imageTooLarge' },
    });

    vi.mocked(coordinator.importImage).mockRejectedValueOnce(new PresentationImageImportUnavailableError());
    await expect(invokeRegisteredHandler('slides:import-image', {
      documentId: 'presentation-1', bytes: Uint8Array.from([1, 2, 3]).buffer,
    })).resolves.toMatchObject({
      success: false,
      userMessage: { key: 'slides.backendError.imageStoreUnavailable' },
    });

    vi.mocked(coordinator.copyObjects).mockRejectedValueOnce(new PresentationCopyDocumentChangedError());
    await expect(invokeRegisteredHandler('slides:copy-objects', {
      documentId: 'presentation-1',
      revisionId: 'v1',
      targets: [{ slideKey: 'overview', editKey: 'title' }],
    })).resolves.toMatchObject({
      success: false,
      userMessage: { key: 'slides.backendError.copyDocumentChanged' },
    });

    vi.mocked(coordinator.copyObjects).mockRejectedValueOnce(new PresentationCopyUnsupportedTargetError('frame'));
    await expect(invokeRegisteredHandler('slides:copy-objects', {
      documentId: 'presentation-1',
      revisionId: 'v1',
      targets: [{ slideKey: 'overview', editKey: 'card' }],
    })).resolves.toMatchObject({
      success: false,
      userMessage: { key: 'slides.backendError.copyUnsupportedTarget' },
    });

    vi.mocked(coordinator.exportPresentation).mockRejectedValueOnce(
      new PresentationExportWriteError('target_unwritable', 'EACCES: permission denied'),
    );
    await expect(invokeRegisteredHandler('slides:export', {
      nodeId: 'presentation-1', targetToken: 'target-1', format: 'pptx', chartMode: 'native',
    })).resolves.toEqual({
      success: false,
      error: 'EACCES: permission denied',
      userMessage: {
        key: 'slides.backendError.exportTargetUnwritable',
        diagnostic: 'EACCES: permission denied',
      },
    });

    vi.mocked(coordinator.exportPresentation).mockRejectedValueOnce(
      new PresentationExportWriteError('disk_full', 'ENOSPC: no space left on device'),
    );
    await expect(invokeRegisteredHandler('slides:export', {
      nodeId: 'presentation-1', targetToken: 'target-1', format: 'pptx', chartMode: 'native',
    })).resolves.toMatchObject({
      success: false,
      userMessage: { key: 'slides.backendError.exportDiskFull' },
    });

    vi.mocked(coordinator.exportPresentation).mockRejectedValueOnce(
      new PresentationUnresolvedDraftError('export', 'slides.codegen.typecheck'),
    );
    await expect(invokeRegisteredHandler('slides:export', {
      nodeId: 'presentation-1', targetToken: 'target-1', format: 'pptx', chartMode: 'native',
    })).resolves.toMatchObject({
      success: false,
      userMessage: { key: 'slides.backendError.unresolvedDraft' },
    });

    vi.mocked(coordinator.exportPresentation).mockRejectedValueOnce(
      new SlidesPageRasterizationError('slides.page-raster.pixel_budget_exceeded', 'too large'),
    );
    await expect(invokeRegisteredHandler('slides:export', {
      nodeId: 'presentation-1', targetToken: 'target-1', format: 'pptx', chartMode: 'native',
    })).resolves.toMatchObject({
      success: false,
      userMessage: { key: 'slides.backendError.exportResolutionTooLarge' },
    });

    vi.mocked(coordinator.readViewSnapshot).mockRejectedValueOnce(new PresentationNotFoundError('presentation-1'));
    await expect(invokeRegisteredHandler('slides:view-snapshot', {
      nodeId: 'presentation-1',
      knownHashes: [],
    })).resolves.toMatchObject({
      success: false,
      userMessage: { key: 'slides.backendError.documentNotFound' },
    });

    vi.mocked(coordinator.readSourceSlicesForAiEdit).mockRejectedValueOnce(
      new CodegenPresentationError('source span 10-12 is out of range [1, 5]', 8),
    );
    await expect(invokeRegisteredHandler('slides:source-slices', {
      nodeId: 'presentation-1',
      conversationId: 'conv-1',
      targets: [{ elementId: 'el-1', slideNumber: 1, kind: 'text', sourceSpan: { startLine: 10, endLine: 12 } }],
    })).resolves.toMatchObject({
      success: false,
      userMessage: { key: 'slides.backendError.sourceSelectionStale' },
    });

    // 内部故障不附带 userMessage，留给界面按操作兜底。
    vi.mocked(coordinator.exportPresentation).mockRejectedValueOnce(new Error('SQLITE_IOERR: disk I/O error'));
    const internalFailure = await invokeRegisteredHandler('slides:export', {
      nodeId: 'presentation-1', targetToken: 'target-1', format: 'pptx', chartMode: 'native',
    });
    expect(internalFailure).toEqual({
      success: false,
      error: 'SQLITE_IOERR: disk I/O error',
    });
  });

  it('returns unresolved draft as build-state data instead of an IPC failure', async () => {
    const coordinator = makeCoordinator();
    vi.mocked(coordinator.getDocumentBuildState).mockResolvedValueOnce({
      state: 'draft',
      presentationId: 'presentation-1',
      versionId: 'version-1',
      versionNumber: 1,
      sourceHash: 'a'.repeat(64),
      draftStatus: {
        baseVersionId: 'version-1',
        baseVersionNumber: 1,
        errorKind: 'slides.codegen.typecheck',
        errorSummary: 'TS8006 at line 1',
        updatedAt: 100,
      },
    });
    registerTestHandlers(coordinator);

    await expect(invokeRegisteredHandler('slides:build-state', {
      nodeId: 'presentation-1',
    })).resolves.toMatchObject({
      success: true,
      data: {
        state: 'draft',
        draftStatus: { errorKind: 'slides.codegen.typecheck' },
      },
    });
  });

  it.each(['text', 'shape'] as const)('validates and forwards a %s text edit as a typed business command', async (targetKind) => {
    const coordinator = makeCoordinator();
    registerTestHandlers(coordinator);
    const command = {
      commandId: 'c8356051-a487-4cd3-863f-47db0079f991',
      documentId: 'presentation-1',
      expectedBase: {
        revisionId: 'version-1',
        revision: 1,
        sourceHash: 'a'.repeat(64),
      },
      operation: {
        op: 'set_text_content', targetKind,
        target: { slideKey: 'overview', editKey: 'headline' },
        content: 'Updated',
      },
    } as const;

    // 用户在界面里的编辑要记到用户名下：Host 绑定好的记账口原样交给人工编辑，在提交事务里登记。
    const recordDocumentChange = vi.fn();
    const event = {};
    rendererContexts.set(event, { rendererSessionId: 'renderer-1', signal: new AbortController().signal, recordDocumentChange });

    await expect(invokeRegisteredHandler('slides:manual-edit', command, event)).resolves.toEqual({
      success: true,
      data: {
        status: 'committed',
        commandId: command.commandId,
        documentId: 'presentation-1',
        revisionId: 'version-2',
        revision: 2, history: { revisionId: 'version-2', undoDepth: 1, redoDepth: 0 },
      },
    });
    expect(coordinator.submitManualEdit).toHaveBeenCalledWith(command, recordDocumentChange);
  });

  it('transfers template buffers and strict export requests through OperationResult data', async () => {
    const coordinator = makeCoordinator();
    registerTestHandlers(coordinator);

    await expect(invokeRegisteredHandler('slides:template-import', {
      fileName: 'template.pptx',
      name: 'Template',
      description: 'demo',
      buffer: Uint8Array.from([1, 2, 3]),
    })).resolves.toEqual({
      success: true,
      data: template,
    });
    expect(coordinator.importTemplate).toHaveBeenCalledWith(Buffer.from([1, 2, 3]), 'Template', 'demo');

    await expect(invokeRegisteredHandler('slides:export', {
      nodeId: 'presentation-1',
      targetToken: 'target-1',
      format: 'pptx',
      chartMode: 'native',
    })).resolves.toEqual({
      success: true,
      data: {
        format: 'pptx',
        fileName: 'deck.pptx',
        byteLength: 3,
      },
    });
    expect(coordinator.exportPresentation).toHaveBeenCalledWith({
      nodeId: 'presentation-1',
      targetToken: 'target-1',
      format: 'pptx',
      chartMode: 'native',
    });
  });

  it('reads coordinator lazily when a registered handler is invoked', async () => {
    const coordinator = makeCoordinator();
    const readCoordinator = vi.fn(() => coordinator);

    registerSlidesIpcHandlersForCoordinatorProvider(readCoordinator, registerBackendPluginIpcHandler, vi.fn());

    expect(readCoordinator).not.toHaveBeenCalled();

    await expect(invokeRegisteredHandler('slides:templates-list', undefined)).resolves.toEqual({
      success: true,
      data: [templateSummary],
    });
    expect(readCoordinator).toHaveBeenCalledTimes(1);
    expect(coordinator.listTemplates).toHaveBeenCalledTimes(1);
  });
});

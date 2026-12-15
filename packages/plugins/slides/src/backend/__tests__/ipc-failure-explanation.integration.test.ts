// @vitest-environment jsdom
import { createApp, defineComponent, h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  registerMessageCatalogs,
  useLocalization,
  useLocalizationStore,
} from '@/app/localization';
import { PluginDocumentImageAssetError } from '@plugin/backend/documentImageAsset';
import {
  SLIDES_PLUGIN_ID,
  type DeckPreview,
  type PresentationInfo,
  type PresentationRenderModel,
  type SlidesSourceSlicesOutput,
  type TemplateSpec,
  type TemplateSummary,
} from '@plugin/slides/shared';
import {
  registerSlidesIpcHandlersForCoordinatorProvider,
  type SlidesBackendIpcHandler,
  type SlidesIpcCoordinatorPort,
} from '../ipc';
import {
  PresentationCopyDocumentChangedError,
  PresentationCopyUnsupportedTargetError,
  PresentationImageImportUnavailableError,
} from '../features/presentationManualEditing/definitions/presentationObjectTransferErrors';
import { PresentationExportRuntime } from '../features/presentationExport/orchestration/PresentationExportRuntime';
import {
  PresentationNotFoundError,
  PresentationUnresolvedDraftError,
} from '../persistence/definitions/presentationRepository';
import { makePresentationView } from '../../shared/presentationViewSnapshot/testing/viewFixture';
import { SLIDES_MESSAGE_CATALOGS } from '../../renderer/ports/slidesMessageCatalogs';
import {
  resolvePresentationReadFailureMessage,
  useSlidesDocumentRuntime,
  useSlidesStore,
} from '../../renderer/features/documentRuntime';
import { installTestPresentation } from '../../renderer/features/documentRuntime/testing/installTestPresentation';
import { useElementInsertion } from '../../renderer/features/elementInsertion/orchestration/useElementInsertion';
import { createElementClipboard } from '../../renderer/features/elementClipboard/orchestration/useElementClipboard';
import { useImageEditing } from '../../renderer/features/imageEditing/orchestration/useImageEditing';
import { useSlidesManualSelectionStore } from '../../renderer/features/manualEditing/selection';
import {
  provideManualEditSubmission,
  useSlidesManualSubmissionStore,
} from '../../renderer/features/manualEditing/submission';
import { runPresentationExport } from '../../renderer/features/presentationExport/orchestration/presentationExportWorkflow';
import { describePresentationExportFailure } from '../../renderer/features/presentationExport/functions/describePresentationExportFailure';
import { usePresentationExportMessages } from '../../renderer/features/presentationExport/ui/usePresentationExportMessages';
import { usePresentationExportStore } from '../../renderer/features/presentationExport/store/presentationExportStore';

const requestTargetMock = vi.hoisted(() => vi.fn());
const showNotificationMock = vi.hoisted(() => vi.fn());

vi.mock('@plugin/renderer/exportArtifact', () => ({
  requestExportArtifactTarget: requestTargetMock,
}));

vi.mock('@plugin/renderer/workspaceRuntime', () => ({
  notifyWorkspaceDocumentOpened: vi.fn(async () => ({ success: true })),
  showWorkspaceNotification: showNotificationMock,
}));

function createCoordinatorStub(): SlidesIpcCoordinatorPort {
  const preview: DeckPreview = {
    nodeId: 'deck-1', versionNumber: 1, title: 'Deck',
    slideSize: { width: 10, height: 5.625 }, slides: [],
    theme: { colors: {}, fonts: { major: 'Arial', minor: 'Arial' } }, warnings: [],
  };
  const info: PresentationInfo = {
    slideCount: 0, slideSize: { width: 10, height: 5.625 }, slides: [],
    theme: { colors: {}, fonts: { major: 'Arial', minor: 'Arial' } }, masters: [],
  };
  const renderModel: PresentationRenderModel = {
    presentationId: 'deck-1', title: 'Deck', version: 1, sourceKind: 'generated',
    slideSize: { width: 10, height: 5.625, unit: 'in' }, slides: [],
    capabilities: { hasSemanticRender: true, hasReferencePreview: false, hasHitTest: true, hasSelection: true },
  };
  const slices: SlidesSourceSlicesOutput = {
    presentationId: 'deck-1', title: 'Deck', versionId: 'v1', sourceOrigin: 'compiled',
    sourceKey: 'deck.js', totalLines: 10, slices: [],
  };
  const template: TemplateSpec = { id: 't1', name: 'T', theme: {}, layouts: [], masters: [] };
  const templateSummary: TemplateSummary = { id: 't1', name: 'T', usageCount: 0, createdAt: 1 };
  return {
    readViewSnapshot: vi.fn(async () => { throw new Error('unused'); }),
    importImage: vi.fn(async () => ({ assetId: 'owned', width: 100, height: 100 })),
    copyObjects: vi.fn(async () => []),
    readManualEditHistory: vi.fn(async () => ({ revisionId: 'v1', undoDepth: 0, redoDepth: 0 })),
    readSourceSlicesForAiEdit: vi.fn(async () => slices),
    inspect: vi.fn(async () => info),
    getPreview: vi.fn(async () => preview),
    getDocumentBuildState: vi.fn(async () => ({
      state: 'ready' as const, presentationId: 'deck-1', versionId: 'v1', versionNumber: 1, sourceHash: 'a'.repeat(64),
    })),
    getRenderModel: vi.fn(async () => renderModel),
    submitManualEdit: vi.fn(async command => ({
      status: 'committed' as const, commandId: command.commandId, documentId: command.documentId,
      revisionId: 'v2', revision: 2, history: { revisionId: 'v2', undoDepth: 1, redoDepth: 0 },
    })),
    listTemplates: vi.fn(async () => [templateSummary]),
    importTemplate: vi.fn(async () => template),
    exportPresentation: vi.fn(async request => ({
      format: request.format, fileName: 'Deck.pptx', byteLength: 4,
    })),
  };
}

function mountComposable<T>(factory: () => T): { readonly value: T; readonly unmount: () => void } {
  let result: T | undefined;
  const Child = defineComponent({
    setup() {
      result = factory();
      return () => null;
    },
  });
  const app = createApp(defineComponent({
    setup() {
      provideManualEditSubmission({
        enqueue: () => ({
          clientOperationId: 'op-1',
          settled: Promise.resolve({ status: 'presented' as const, commandId: 'op-1', revision: 2 }),
        }),
        flush: async () => {},
        refreshPresentation: async () => {},
      });
      return () => h(Child);
    },
  }));
  const host = document.createElement('div');
  app.mount(host);
  if (result === undefined) throw new Error('Composable failed to mount');
  return { value: result, unmount: () => app.unmount() };
}

/**
 * 串联真实后端 IPC handler → 真实 Host pluginIpcClient → 真实 slidesApi / readPresentationView → 界面业务编排，
 * 验证稳定 userMessage 键在双语下送达显示层，且无键内部错误退回操作兜底。
 */
describe('Slides 后台失败到界面说明全链路', () => {
  let coordinator: SlidesIpcCoordinatorPort;
  let handlers: Map<string, SlidesBackendIpcHandler>;
  let invokeOverride: ((pluginId: string, channel: string, payload: unknown) => Promise<unknown>) | null;

  beforeEach(() => {
    setActivePinia(createPinia());
    SLIDES_MESSAGE_CATALOGS.forEach(registerMessageCatalogs);
    vi.clearAllMocks();
    coordinator = createCoordinatorStub();
    handlers = new Map();
    invokeOverride = null;
    registerSlidesIpcHandlersForCoordinatorProvider(
      () => coordinator,
      (pluginId, channel, handler) => {
        if (pluginId === SLIDES_PLUGIN_ID) handlers.set(channel, handler);
      },
      () => true,
    );
    vi.stubGlobal('window', {
      electronAPI: {
        'plugin:invoke': async (pluginId: string, channel: string, payload: unknown) => {
          if (invokeOverride) return invokeOverride(pluginId, channel, payload);
          const handler = handlers.get(channel);
          if (!handler) throw new Error(`Missing handler: ${pluginId}/${channel}`);
          return handler(undefined, payload);
        },
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ['zh-CN', '图片格式', '重试'],
    ['en-US', 'image format', 'retry'],
  ] as const)('插入坏图片时按 %s 显示格式无效说明而不建议盲目重试，并把原文记进诊断日志', async (locale, expectedHint, forbiddenRetryHint) => {
    useLocalizationStore().setCurrentLocale(locale);
    installTestPresentation({ documentId: 'deck-1', ...makePresentationView('deck-1', 1) });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(coordinator.importImage).mockRejectedValueOnce(new PluginDocumentImageAssetError('invalid_media'));

    const mounted = mountComposable(() => useElementInsertion());
    try {
      const badPng = new File([Uint8Array.from([0x00, 0x01, 0x02])], 'broken.png', { type: 'image/png' });
      await mounted.value.insertImage(badPng);
      const notice = useSlidesManualSubmissionStore().notice ?? '';
      expect(notice.toLowerCase()).toContain(expectedHint.toLowerCase());
      expect(notice.toLowerCase()).not.toContain(forbiddenRetryHint.toLowerCase());
      expect(notice).not.toContain('invalid_media');
      expect(warn).toHaveBeenCalledWith(
        'slides.element_insertion.warning',
        expect.objectContaining({
          detail: 'SlidesIpcError (application): Plugin document image asset failed: invalid_media',
        }),
      );
    } finally {
      mounted.unmount();
    }
  });

  it('替换图片遇到图片存储不可用与内部无键故障时，分别显示专用说明与兜底说明', async () => {
    installTestPresentation({ documentId: 'deck-1', ...makePresentationView('deck-1', 1) });
    useSlidesManualSelectionStore().selectTargets([{
      elementId: 'figure', nodeKind: 'image', targetKind: 'image', capabilities: [],
      authoringRef: { slideKey: 'overview', editKey: 'figure' }, authoringAncestorRefs: [],
      bounds: { x: 1, y: 1, w: 2, h: 1 }, polygon: [], translationElementIds: ['figure'],
    }]);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mounted = mountComposable(() => useImageEditing());
    const file = () => new File([Uint8Array.from([1, 2, 3])], 'pic.png', { type: 'image/png' });
    try {
      useLocalizationStore().setCurrentLocale('en-US');
      vi.mocked(coordinator.importImage).mockRejectedValueOnce(new PresentationImageImportUnavailableError());
      await mounted.value.replaceFile(file());
      const unavailableNotice = useSlidesManualSubmissionStore().notice ?? '';
      expect(unavailableNotice).toContain('Image storage');
      expect(unavailableNotice).not.toContain('图片导入暂不可用');

      // 无稳定键的内部故障回退到操作级兜底说明。
      vi.mocked(coordinator.importImage).mockRejectedValueOnce(new Error('unexpected sqlite panic'));
      await mounted.value.replaceFile(file());
      const fallbackNotice = useSlidesManualSubmissionStore().notice ?? '';
      expect(fallbackNotice).not.toBe(unavailableNotice);
      expect(fallbackNotice).toContain('Image import failed');
      expect(fallbackNotice).not.toContain('sqlite');
    } finally {
      mounted.unmount();
    }
  });

  it.each([
    ['zh-CN', '保存位置', '草稿'],
    ['en-US', 'save location', 'unresolved draft'],
  ] as const)('导出落盘不可写与未修复草稿在 %s 下经真实 ExportRuntime 传到导出窗口', async (locale, unwritableHint, draftHint) => {
    useLocalizationStore().setCurrentLocale(locale);
    installTestPresentation({ documentId: 'deck-1' });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const exportRuntime = new PresentationExportRuntime({
      loadNativePptx: async () => ({ buffer: Buffer.from([80, 75, 3, 4]), fileName: 'Deck.pptx' }),
      loadRasterSource: async () => { throw new Error('unused'); },
      rasterizePages: async () => { throw new Error('unused'); },
      reportImageProgress: () => {},
      renderRasterPdf: async () => { throw new Error('unused'); },
      assembleDeck: async () => { throw new Error('unused'); },
      commitArtifact: async () => {
        throw new Error("App Server RPC handler_failed: EACCES: permission denied, open '/ro/Deck.pptx'");
      },
    });
    vi.mocked(coordinator.exportPresentation).mockImplementationOnce(request => exportRuntime.export(request));

    const exportStore = usePresentationExportStore();
    exportStore.open('pptx');
    requestTargetMock.mockResolvedValueOnce({ status: 'authorized', target: { token: 't1', fileName: 'Deck.pptx' } });
    await runPresentationExport('pptx');
    const unwritable = exportStore.failure && describePresentationExportFailure(
      exportStore.failure,
      usePresentationExportMessages(),
      useLocalization().message,
    );
    expect(unwritable?.text.toLowerCase()).toContain(unwritableHint.toLowerCase());
    expect(unwritable?.text).not.toContain('EACCES');
    expect(unwritable?.log).toContain('SlidesIpcError (application):');
    expect(unwritable?.log).toContain('EACCES');
    exportStore.close();

    vi.mocked(coordinator.exportPresentation).mockRejectedValueOnce(
      new PresentationUnresolvedDraftError('export', 'slides.codegen.typecheck'),
    );
    exportStore.open('pptx');
    requestTargetMock.mockResolvedValueOnce({ status: 'authorized', target: { token: 't2', fileName: 'Deck.pptx' } });
    await runPresentationExport('pptx');
    const draft = exportStore.failure && describePresentationExportFailure(
      exportStore.failure,
      usePresentationExportMessages(),
      useLocalization().message,
    );
    expect(draft?.text.toLowerCase()).toContain(draftHint.toLowerCase());
    expect(draft?.text).not.toContain('deck.js');
    exportStore.close();
  });

  it('打开文稿遇到文稿不存在与通道投递未知时，分别给出说明并把 failureKind 写入错误日志', async () => {
    const runtime = useSlidesDocumentRuntime();
    const store = useSlidesStore();

    vi.mocked(coordinator.readViewSnapshot).mockRejectedValueOnce(new PresentationNotFoundError('deck-missing'));
    await runtime.loadDeck('deck-missing');
    expect(store.deckError?.reason).toBe('backend_message');
    expect(store.deckError?.detail).toContain('SlidesIpcError (application):');
    expect(store.deckError?.detail).toContain('Presentation not found: deck-missing');

    useLocalizationStore().setCurrentLocale('zh-CN');
    const zhTitle = store.deckError && resolvePresentationReadFailureMessage(store.deckError, useLocalization().message);
    expect(zhTitle).toContain('找不到');
    expect(zhTitle).not.toContain('Presentation not found');

    useLocalizationStore().setCurrentLocale('en-US');
    const enTitle = store.deckError && resolvePresentationReadFailureMessage(store.deckError, useLocalization().message);
    expect(enTitle).toContain('could not be found');
    expect(enTitle).not.toContain('deck-missing');

    // Host IPC 通道抛出异常 → delivery_unknown，走兜底说明且错误日志记录 delivery_unknown。
    invokeOverride = async () => { throw new Error('IPC channel closed'); };
    await runtime.loadDeck('deck-1');
    expect(store.deckError?.reason).toBe('unexpected');
    expect(store.deckError?.detail).toBe('SlidesIpcError (delivery_unknown): IPC channel closed');
    const fallbackTitle = store.deckError && resolvePresentationReadFailureMessage(store.deckError, useLocalization().message);
    expect(fallbackTitle).toContain('Unable to open');
  });

  it('复制对象遇到文稿已变化、不支持独立复制和无键错误时，给出对应双语说明或兜底', async () => {
    installTestPresentation({ documentId: 'deck-1', ...makePresentationView('deck-1', 1) });
    useSlidesManualSelectionStore().selectTargets([{
      elementId: 'badge', nodeKind: 'shape', targetKind: 'shape', capabilities: ['copy'],
      authoringRef: { slideKey: 'overview', editKey: 'badge' }, authoringAncestorRefs: [],
      bounds: { x: 1, y: 1, w: 2, h: 1 }, polygon: [], translationElementIds: ['badge'],
    }]);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mounted = mountComposable(() => createElementClipboard({
      enqueue: () => ({ clientOperationId: 'op', settled: new Promise(() => {}) }),
      flush: async () => {},
      refreshPresentation: async () => {},
    }));
    try {
      useLocalizationStore().setCurrentLocale('en-US');
      vi.mocked(coordinator.copyObjects).mockRejectedValueOnce(new PresentationCopyDocumentChangedError());
      expect(await mounted.value.copy()).toBe(false);
      expect(useSlidesManualSubmissionStore().notice).toContain('changed while copying');

      useLocalizationStore().setCurrentLocale('zh-CN');
      vi.mocked(coordinator.copyObjects).mockRejectedValueOnce(new PresentationCopyUnsupportedTargetError('frame'));
      expect(await mounted.value.copy()).toBe(false);
      expect(useSlidesManualSubmissionStore().notice).toContain('所在幻灯片');

      // 无稳定键时回退到复制兜底文案。
      vi.mocked(coordinator.copyObjects).mockRejectedValueOnce(new Error('unexpected copy crash'));
      expect(await mounted.value.copy()).toBe(false);
      expect(useSlidesManualSubmissionStore().notice).toContain('复制失败');
      expect(useSlidesManualSubmissionStore().notice).not.toContain('unexpected copy crash');
    } finally {
      mounted.unmount();
    }
  });
});

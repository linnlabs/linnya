import { documentSaveNotificationKey, hideWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
import { installTestPresentation } from '../../documentRuntime/testing/installTestPresentation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type {
  PresentationExportRequest,
  PresentationImageExportProgress,
} from '@plugin/slides/shared/presentationExport';
import { registerSlidesDocumentSaveParticipant } from '../../documentRuntime';
import { runPresentationExport } from './presentationExportWorkflow';
import { usePresentationExportStore } from '../store/presentationExportStore';
import { registerMessageCatalogs, useLocalization, useLocalizationStore } from '@/app/localization';
import { SlidesIpcError } from '@plugin/slides/shared/ipc';
import { SLIDES_BACKEND_FAILURE_MESSAGES } from '../../../shared/backendFailureMessages';
import { PRESENTATION_EXPORT_MESSAGES } from '../definitions/presentationExportMessages';
import { describePresentationExportFailure } from '../functions/describePresentationExportFailure';
import { usePresentationExportMessages } from '../ui/usePresentationExportMessages';

const requestTargetMock = vi.hoisted(() => vi.fn());
const exportPresentationMock = vi.hoisted(() => vi.fn());
const onImageExportProgressMock = vi.hoisted(() => vi.fn());
const showNotificationMock = vi.hoisted(() => vi.fn());

vi.mock('@plugin/renderer/exportArtifact', () => ({
  requestExportArtifactTarget: requestTargetMock,
}));

vi.mock('@plugin/renderer/workspaceRuntime', async importOriginal => ({
  ...await importOriginal<typeof import('@plugin/renderer/workspaceRuntime')>(),
  hideWorkspaceNotification: vi.fn(),
  notifyWorkspaceDocumentOpened: vi.fn(),
  showWorkspaceNotification: showNotificationMock,
}));

vi.mock('../../../services/slidesApi', () => ({
  slidesApi: {
    exportPresentation: exportPresentationMock,
    onPresentationImageExportProgress: onImageExportProgressMock,
  },
}));

describe('runPresentationExport', () => {
  let unregister: (() => void) | undefined;
  afterEach(() => unregister?.());
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    installTestPresentation({ documentId: 'deck-1' });
  });

  it('保存位置取消后不调用 backend，并保留当前独立弹窗', async () => {
    const store = usePresentationExportStore();
    store.open('images');
    requestTargetMock.mockResolvedValueOnce({ status: 'cancelled' });

    await runPresentationExport('images');

    expect(exportPresentationMock).not.toHaveBeenCalled();
    expect(store.activeDialog).toBe('images');
    expect(store.isExporting).toBe(false);
  });

  it('PPTX 默认关闭图表图片化，完成后关闭弹窗并提示文件名', async () => {
    const store = usePresentationExportStore();
    store.open('pptx');
    requestTargetMock.mockResolvedValueOnce({
      status: 'selected',
      target: { token: 'target-1', fileName: 'Deck.pptx' },
    });
    exportPresentationMock.mockResolvedValueOnce({
      format: 'pptx',
      fileName: 'Deck.pptx',
      byteLength: 123,
    });

    await runPresentationExport('pptx');

    expect(exportPresentationMock).toHaveBeenCalledWith({
      nodeId: 'deck-1',
      targetToken: 'target-1',
      format: 'pptx',
      chartMode: 'native',
    });
    expect(store.activeDialog).toBeNull();
    expect(showNotificationMock).toHaveBeenCalledWith(
      '已导出 Deck.pptx',
      'success',
    );
  });

  it('选定导出目标后等待保存屏障，再读取后端文稿', async () => {
    usePresentationExportStore().open('pptx');
    let finishSave!: () => void;
    const saved = new Promise<void>(resolve => { finishSave = resolve; });
    unregister = registerSlidesDocumentSaveParticipant({ readDocumentId: () => 'deck-1', save: async () => { await saved; return true; } });
    requestTargetMock.mockResolvedValueOnce({ status: 'selected', target: { token: 'target', fileName: 'Deck.pptx' } });
    exportPresentationMock.mockResolvedValueOnce({ format: 'pptx', fileName: 'Deck.pptx', byteLength: 1 });
    const exporting = runPresentationExport('pptx');
    await Promise.resolve();
    expect(exportPresentationMock).not.toHaveBeenCalled();
    finishSave(); await exporting;
    expect(exportPresentationMock).toHaveBeenCalledOnce();
  });

  it('保存屏障拒绝时不导出旧 revision，照原样显示写给用户的说明，没有错误日志', async () => {
    const store = usePresentationExportStore();
    store.open('pptx');
    unregister = registerSlidesDocumentSaveParticipant({ readDocumentId: () => 'deck-1',
      save: async () => { throw new Error('Unsaved text'); } });
    requestTargetMock.mockResolvedValueOnce({ status: 'selected', target: { token: 'target', fileName: 'Deck.pptx' } });
    await runPresentationExport('pptx');
    expect(exportPresentationMock).not.toHaveBeenCalled();
    expect(store.activeDialog).toBe('pptx');
    expect(showNotificationMock).toHaveBeenCalledWith('导出失败：Unsaved text', 'error', { recoveryKey: documentSaveNotificationKey('deck-1') });
    expect(store.failure).toEqual({ reason: 'save_blocked', explanation: 'Unsaved text' });
    expect(hideWorkspaceNotification).not.toHaveBeenCalled();

    unregister();
    unregister = registerSlidesDocumentSaveParticipant({ readDocumentId: () => 'deck-1', save: async () => true });
    requestTargetMock.mockResolvedValueOnce({ status: 'selected', target: { token: 'target', fileName: 'Deck.pptx' } });
    exportPresentationMock.mockResolvedValueOnce({ format: 'pptx', fileName: 'Deck.pptx', byteLength: 1 });
    await runPresentationExport('pptx');
    expect(hideWorkspaceNotification).toHaveBeenCalledWith(documentSaveNotificationKey('deck-1'));
    expect(exportPresentationMock).toHaveBeenCalledOnce();
  });

  it('后台导出失败无稳定键时按界面语言给兜底说明，原文和 failureKind 只进错误日志', async () => {
    registerMessageCatalogs(PRESENTATION_EXPORT_MESSAGES);
    registerMessageCatalogs(SLIDES_BACKEND_FAILURE_MESSAGES);
    const store = usePresentationExportStore();
    for (const [locale, text, notice] of [
      ['zh-CN', '导出失败，请重试', '导出失败，原因见导出窗口。'],
      ['en-US', 'Export failed. Try again', 'Export failed. See the export window for details.'],
    ] as const) {
      useLocalizationStore().setCurrentLocale(locale);
      store.open('pptx');
      requestTargetMock.mockResolvedValueOnce({ status: 'selected', target: { token: 'target', fileName: 'Deck.pptx' } });
      exportPresentationMock.mockRejectedValueOnce(new SlidesIpcError('internal export crash', { failureKind: 'application' }));
      await runPresentationExport('pptx');
      const description = store.failure && describePresentationExportFailure(
        store.failure,
        usePresentationExportMessages(),
        useLocalization().message,
      );
      expect(description?.text).toContain(text);
      expect(description?.text).not.toContain('internal export crash');
      expect(description?.log).toBe('SlidesIpcError (application): internal export crash');
      expect(showNotificationMock).toHaveBeenLastCalledWith(notice, 'error', undefined);
      expect(store.activeDialog).toBe('pptx');
      store.close();
    }
  });

  it('后台导出给出稳定说明键时优先按键翻译，并随界面语言切换', async () => {
    registerMessageCatalogs(PRESENTATION_EXPORT_MESSAGES);
    registerMessageCatalogs(SLIDES_BACKEND_FAILURE_MESSAGES);
    const store = usePresentationExportStore();
    useLocalizationStore().setCurrentLocale('zh-CN');
    store.open('pptx');
    requestTargetMock.mockResolvedValueOnce({ status: 'selected', target: { token: 'target', fileName: 'Deck.pptx' } });
    exportPresentationMock.mockRejectedValueOnce(new SlidesIpcError('EACCES: permission denied', {
      failureKind: 'application',
      userMessage: {
        key: 'slides.backendError.exportTargetUnwritable',
        diagnostic: 'EACCES: permission denied',
      },
    }));
    await runPresentationExport('pptx');
    expect(store.failure).toMatchObject({
      reason: 'backend_message',
      messageKey: 'slides.backendError.exportTargetUnwritable',
      detail: 'SlidesIpcError (application): EACCES: permission denied',
    });
    const zh = store.failure && describePresentationExportFailure(
      store.failure,
      usePresentationExportMessages(),
      useLocalization().message,
    );
    expect(zh?.text).toContain('保存位置');
    expect(zh?.text).not.toContain('EACCES');
    expect(zh?.log).toBe('SlidesIpcError (application): EACCES: permission denied');

    useLocalizationStore().setCurrentLocale('en-US');
    const en = store.failure && describePresentationExportFailure(
      store.failure,
      usePresentationExportMessages(),
      useLocalization().message,
    );
    expect(en?.text).toContain('save location');
    expect(en?.text).not.toContain('EACCES');
    store.close();
  });

  it('图片导出只接纳本次导出的页级进度，并在完成后取消订阅', async () => {
    const store = usePresentationExportStore();
    const stopProgress = vi.fn();
    let emitProgress: ((progress: {
      exportId: string;
      completedPages: number;
      totalPages: number;
    }) => void) | undefined;
    store.open('images');
    requestTargetMock.mockResolvedValueOnce({
      status: 'selected',
      target: { token: 'target-images', fileName: 'Deck-images.zip' },
    });
    onImageExportProgressMock.mockImplementationOnce((
      callback: (progress: PresentationImageExportProgress) => void,
    ) => {
      emitProgress = callback;
      return stopProgress;
    });
    exportPresentationMock.mockImplementationOnce(async (request: PresentationExportRequest) => {
      if (request.format !== 'images') throw new Error('Expected image export request');
      emitProgress?.({ exportId: 'another-export', completedPages: 9, totalPages: 9 });
      emitProgress?.({ exportId: request.exportId, completedPages: 2, totalPages: 5 });
      expect(store.completedImagePages).toBe(2);
      expect(store.totalImagePages).toBe(5);
      return {
        format: 'images',
        fileName: 'Deck-images.zip',
        byteLength: 456,
      };
    });

    await runPresentationExport('images');

    expect(exportPresentationMock).toHaveBeenCalledWith({
      nodeId: 'deck-1',
      targetToken: 'target-images',
      exportId: expect.any(String),
      format: 'images',
      widthPx: 1920,
    });
    expect(stopProgress).toHaveBeenCalledOnce();
    expect(store.activeDialog).toBeNull();
  });
});

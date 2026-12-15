import { computed } from 'vue';
import type { PresentationFrame } from '../definitions/documentPresentation';
import type { PendingStructureSelection } from '../definitions/documentPresentation';
import { resolvePresentationSelection, resolveRequestedSlideIndex } from '../functions/presentationSelection';
import type { SlideRenderModel } from '@plugin/slides/shared/renderModel';
import { notifyWorkspaceDocumentOpened } from '@plugin/renderer/workspaceRuntime';
import type { ViewJsonRecord } from '@plugin/slides/shared/presentationViewSnapshot';
import { useSlidesStore } from '../store/slidesDocumentStore';
import { createActiveDeckRefreshCoordinator } from './createActiveDeckRefreshCoordinator';
import { readPresentationView } from './readPresentationView';
import { useLocalization } from '@app/localization';
import { DOCUMENT_RUNTIME_FALLBACKS } from '../definitions/documentRuntimeMessages';
import { ViewVersionMismatchError } from '../definitions/viewVersionMismatchError';

const runtimes = new WeakMap<ReturnType<typeof useSlidesStore>, ReturnType<typeof createRuntime>>();
export function useSlidesDocumentRuntime() {
  const store = useSlidesStore();
  let runtime = runtimes.get(store);
  if (!runtime) { runtime = createRuntime(store); runtimes.set(store, runtime); }
  return runtime;
}
/** 打开和刷新共用：只有版本不一致需要用户动手，换成界面语言的说明；其他错误原样上抛。 */
function presentReadFailure(error: unknown): unknown {
  if (!(error instanceof ViewVersionMismatchError)) return error;
  const key = 'slides.documentRuntime.error.viewVersionMismatch';
  return new Error(useLocalization().message(key, DOCUMENT_RUNTIME_FALLBACKS[key]), { cause: error });
}
function createRuntime(store: ReturnType<typeof useSlidesStore>) {
  const presentedRevision = computed(() => {
    const frame = store.presentedFrame;
    return frame?.epoch === store.state.epoch && frame.revision === store.renderModel?.version && frame.slideId === (store.currentSlide?.slideId ?? null)
      ? frame.revision : null;
  });
  function ownsFrame(frame: PresentationFrame): boolean {
    return frame.documentId === store.currentDeckId && frame.revision === store.renderModel?.version
      && frame.slide === store.currentSlide;
  }
  function reportPresentedFrame(frame: PresentationFrame): void {
    if (!ownsFrame(frame)) return;
    store.setPresentedFrame({ epoch: store.state.epoch, revision: frame.revision, slideId: frame.slide?.slideId ?? null });
    store.setPresentationError(null);
  }
  function reportPresentationFailure(frame: PresentationFrame, message: string): void {
    if (ownsFrame(frame)) store.setPresentationError(message);
  }
  let pages = new Map<string, SlideRenderModel>();
  let blocks = new Map<string, ViewJsonRecord>();
  let pendingSelection: PendingStructureSelection | null = null;
  const coordinator = createActiveDeckRefreshCoordinator({
    readDocumentEpoch: () => store.state.epoch,
    isActiveDocument: documentId => store.currentDeckId === documentId,
    hasLoadedRevision: (documentId, revision) => store.currentDeckId === documentId
      && store.documentBuildState?.state === 'ready' && store.renderModel !== null
      && store.documentBuildState.versionNumber >= revision,
    readDocument: read,
  });
  async function read(nodeId: string): Promise<void> {
    const epoch = store.state.epoch;
    const candidate = await readPresentationView(nodeId, blocks, pages)
      .catch((error: unknown) => { throw presentReadFailure(error); });
    const intent = pendingSelection;
    let confirmedRevision: number | null = null;
    if (intent?.epoch === epoch && candidate.installed.buildState.versionNumber > intent.base) {
      confirmedRevision = await intent.confirmed;
      if (pendingSelection === intent) pendingSelection = null;
    }
    if (store.state.epoch !== epoch || store.currentDeckId !== nodeId) return;
    const installedRevision = store.documentBuildState?.versionNumber ?? 0;
    if (candidate.installed.buildState.versionNumber < installedRevision) return;
    const count = candidate.installed.renderModel?.slides.length ?? 0;
    blocks = candidate.blocks; pages = candidate.pages;
    const selectedIndex = resolvePresentationSelection({ currentIndex: store.currentSlideIndex,
      slideCount: count, revision: candidate.installed.buildState.versionNumber,
      selectionEpoch: store.state.selectionEpoch, confirmedRevision, intent });
    store.installSnapshot(candidate.installed, selectedIndex);
  }
  async function loadDeck(nodeId: string): Promise<void> {
    store.beginDocument(nodeId);
    blocks = new Map(); pages = new Map(); pendingSelection = null;
    const epoch = store.state.epoch;
    try {
      await read(nodeId);
      if (store.state.epoch === epoch) {
        const result = await notifyWorkspaceDocumentOpened({ documentId: nodeId });
        if (!result.success) console.error('[Slides] notify-document-opened failed:', result.error);
      }
    } catch (error) {
      if (store.state.epoch === epoch) store.setReadError(error instanceof Error ? error.message : String(error));
    }
  }
  async function refreshDeck(nodeId: string, expectedVersion?: number): Promise<void> {
    await coordinator.refresh({ documentId: nodeId, ...(expectedVersion !== undefined ? { expectedVersion } : {}) });
  }
  async function openDeckAtSlide(nodeId: string, slideNumber: number): Promise<void> {
    if (store.currentDeckId !== nodeId || !store.deckPreview) await loadDeck(nodeId);
    store.setCurrentSlide(resolveRequestedSlideIndex(slideNumber, store.slideCount));
  }
  /** 页序事件可以先于提交回执到达：候选等待归属确认后再原子选页，不能先画旧选择再补 watcher。 */
  function prepareStructureSelection(target: number, base: number): (revision: number | null) => void {
    let confirm!: (revision: number | null) => void;
    const confirmed = new Promise<number | null>(resolve => { confirm = resolve; });
    const intent = { epoch: store.state.epoch, selectionEpoch: store.state.selectionEpoch, target, base, confirmed };
    pendingSelection = intent;
    return revision => {
      confirm(revision);
      if (revision === null && pendingSelection === intent) pendingSelection = null;
    };
  }
  function closeDeck(): void {
    store.$reset(); blocks.clear(); pages.clear(); pendingSelection = null;
  }
  return { presentedRevision, reportPresentedFrame, reportPresentationFailure, loadDeck, refreshDeck, openDeckAtSlide, prepareStructureSelection, closeDeck };
}

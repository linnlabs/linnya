import { createTimer } from '@linnya/renderer-ui';
import { watch } from 'vue';
import { useSlidesManualSelectionStore } from '../features/manualEditing/selection';
import { useSlidesDocumentRuntime } from '../features/documentRuntime';
/**
 * @file registerSlidesRendererPorts.ts
 * @description 注册 Slides 渲染端对 host 暴露的窄能力。
 *
 * 中文说明：
 * - 这里是阶段 2 的 renderer 逻辑插件边界；
 * - conversation / workspace 只通过 SDK port 调用，不再直接 import slides domain；
 * - 重新加载或禁用再启用时必须先调用 unregisterSlidesRendererPorts 注销文案与端口。
 */

import {
  registerDocumentReferenceRuntimeHandler,
  unregisterDocumentReferenceRuntimeHandler,
  type DocumentReferenceFocusResult,
} from '@plugin/renderer/documentReferenceRuntimePort';
import {
  registerRendererDocumentMutationHandler,
  unregisterRendererDocumentMutationHandler,
} from '@plugin/renderer/documentMutationPort';
import {
  registerRendererPageContextProvider,
  unregisterRendererPageContextProvider,
} from '@plugin/renderer/pageContextProvider';
import {
  registerRendererStructuredContextRequirement,
  unregisterRendererStructuredContextRequirement,
} from '@plugin/renderer/structuredContextRequirementPort';
import {
  registerPluginDocumentCreationHandler,
  unregisterPluginDocumentCreationHandler,
} from '@plugin/renderer/pluginDocumentCreationPort';
import { createWorkspaceDocument } from '@plugin/renderer/workspaceRuntime';
import {
  SLIDES_ACTIVE_DOCUMENT_TYPE,
  SLIDES_DOCUMENT_TYPE,
} from '@plugin/slides/shared/pluginMeta';
import {
  buildSlidesDocumentContextFragment,
  buildSlidesPageContextDocument,
  buildSlidesPageContextSelection,
  buildSlidesPageContextSummary,
} from '../features/pageContext';
import type { SlidesDeckPageContextInput } from '../features/pageContext';
import { useSlidesStore } from '../features/documentRuntime';
import { useSlidesRenderStore } from '../store/slidesRenderStore';
import { selectSourceTargets, useSlidesSourceSelectionStore } from '../features/sourceSelection';
import {
  listSlidesReferenceIds,
  resolveSlidesReferenceFocusTarget,
} from '../features/documentReference';
import { clearRenderableImageSourceCache } from '../services/renderAssetSource';
import { validateSlidesElementAiEditStructuredContext } from '../features/elementAiEdit/functions/elementAiEditStructuredContextRequirement';
import { ELEMENT_AI_EDIT_FALLBACKS } from '../features/elementAiEdit/definitions/elementAiEditMessages';
import { slidesApi } from '../services/slidesApi';
import {
  registerMessageCatalogs,
  unregisterMessageCatalogOwner,
  useLocalization,
} from '@app/localization';
import { SLIDES_MESSAGE_CATALOGS } from './slidesMessageCatalogs';
import { SLIDES_CONTRIBUTION_FALLBACKS } from './slidesContributionMessages';

function readSlidesDeckPageContextInput(): SlidesDeckPageContextInput {
  const slidesStore = useSlidesStore();
  return {
    currentDeckId: slidesStore.currentDeckId,
    deckPreview: slidesStore.deckPreview,
    currentSlideIndex: slidesStore.currentSlideIndex,
  };
}

function buildSlidesDocumentInfo() {
  return buildSlidesPageContextDocument(readSlidesDeckPageContextInput());
}

function buildSlidesSelection() {
  const sourceSelectionStore = useSlidesSourceSelectionStore();
  const manualStoreSelection = useSlidesManualSelectionStore();
  return buildSlidesPageContextSelection({
    selectedElementIds: selectSourceTargets({
      nodes: useSlidesRenderStore().currentSlideRender?.elements ?? [],
      manualTargets: manualStoreSelection.selectedTargets,
      sourceElementIds: sourceSelectionStore.selectedElementIds,
    }).map(target => target.elementId),
  });
}

function buildSlidesSummary() {
  return buildSlidesPageContextSummary(readSlidesDeckPageContextInput());
}

function buildSlidesDocumentFragment(): string | null {
  return buildSlidesDocumentContextFragment(readSlidesDeckPageContextInput());
}

export function registerSlidesRendererPorts(): void {
  SLIDES_MESSAGE_CATALOGS.forEach(registerMessageCatalogs);
  registerPluginDocumentCreationHandler({
    id: 'slides.document-create',
    async createDocument({ projectId, parentId, name }) {
      return createWorkspaceDocument({
        projectId,
        parentId,
        name,
        type: SLIDES_DOCUMENT_TYPE,
      });
    },
  });

  registerRendererPageContextProvider({
    id: 'slides.page-context',
    kind: SLIDES_ACTIVE_DOCUMENT_TYPE,
    documentType: SLIDES_DOCUMENT_TYPE,
    buildDocument: buildSlidesDocumentInfo,
    buildSelection: buildSlidesSelection,
    buildSummary: buildSlidesSummary,
    buildDocumentFragment: buildSlidesDocumentFragment,
  });

  registerDocumentReferenceRuntimeHandler({
    documentType: SLIDES_DOCUMENT_TYPE,
    // Host 每次展示时读取这个字段；用取值器让它跟随界面语言。
    get referenceLabel() {
      return useLocalization().message(
        'slides.contribution.referenceLabel',
        SLIDES_CONTRIBUTION_FALLBACKS['slides.contribution.referenceLabel'],
      );
    },
    getCurrentDocumentId() {
      return useSlidesStore().currentDeckId;
    },
    async listReferenceIds(documentId: string) {
      const preview = await slidesApi.getDeckPreview(documentId);
      return listSlidesReferenceIds({
        documentId,
        slides: preview.slides,
      });
    },
    async waitForDocumentReady(documentId: string, timeoutMs: number) {
      const store = useSlidesStore();
      const ready = () => store.currentDeckId === documentId && store.deckPreview !== null;
      if (ready()) return true;
      return new Promise<boolean>(resolve => {
        const timer = createTimer();
        const finish = (result: boolean) => { stop(); timer.cancel(); resolve(result); };
        const stop = watch(ready, value => { if (value) finish(true); }, { flush: 'sync' });
        timer.start(() => finish(false), timeoutMs);
      });
    },
    async focusReference({ documentId, referenceId }): Promise<DocumentReferenceFocusResult> {
      const slidesStore = useSlidesStore();
      if (slidesStore.currentDeckId !== documentId || slidesStore.deckPreview === null) {
        return { status: 'document-not-ready' };
      }

      const target = resolveSlidesReferenceFocusTarget({
        documentId,
        referenceId,
        slides: slidesStore.deckPreview.slides,
      });
      if (!target) {
        return { status: 'reference-not-found' };
      }

      useSlidesManualSelectionStore().clearSelection();
      useSlidesSourceSelectionStore().clearSelection();
      if (target.kind === 'slide') {
        slidesStore.setCurrentSlide(target.slideIndex);
      }
      return { status: 'focused' };
    },
  });

  registerRendererDocumentMutationHandler({
    id: 'slides.document-mutation',
    nodeType: SLIDES_DOCUMENT_TYPE,
    activeDocumentType: SLIDES_ACTIVE_DOCUMENT_TYPE,
    async handleMutation(event) {
      if (event.mutationKind !== 'version') return;
      const slidesStore = useSlidesStore();
      if (slidesStore.currentDeckId !== event.documentId) return;
      await useSlidesDocumentRuntime().refreshDeck(event.documentId, event.versionNumber);
    },
  });

  registerRendererStructuredContextRequirement({
    id: 'slides.element-ai-edit-context',
    validate: input => validateSlidesElementAiEditStructuredContext(input, useLocalization().message(
      'slides.elementAiEdit.error.missingSourceContext',
      ELEMENT_AI_EDIT_FALLBACKS['slides.elementAiEdit.error.missingSourceContext'],
    )),
  });
}

export function unregisterSlidesRendererPorts(): void {
  SLIDES_MESSAGE_CATALOGS.forEach(catalog => unregisterMessageCatalogOwner(catalog.owner));
  unregisterPluginDocumentCreationHandler('slides.document-create');
  unregisterDocumentReferenceRuntimeHandler(SLIDES_DOCUMENT_TYPE);
  unregisterRendererPageContextProvider('slides.page-context');
  unregisterRendererDocumentMutationHandler('slides.document-mutation');
  unregisterRendererStructuredContextRequirement('slides.element-ai-edit-context');
  clearRenderableImageSourceCache();
}

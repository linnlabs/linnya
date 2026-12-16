import type { DocumentImageAsset } from '@app/schemas';
import {
  documentSaveNotificationKey,
  getActiveFileSession,
  hideWorkspaceNotification,
  markActiveFileDirty,
} from '@plugin/renderer/workspaceRuntime';
import { createEmbeddedMarkdownEditor } from '@plugin/renderer/embeddedMarkdownEditor';
import { mountDocumentPreview } from '@plugin/renderer/documentPreview';
import type { CanvasCardId } from '@plugin/canvas/shared';
import { canvasText as t, CanvasUserError } from '../features/localization';
import { registerCanvasReferenceFocus } from '../features/conversationSelection';
import { createCanvasAgentReview } from '../features/agentReview';
import {
  createCanvasCardContent,
  type CanvasCardContent,
  type CanvasCardMediaPort,
} from '../features/cardMedia';
import {
  createCanvasCardCreation,
  installCanvasMediaInput,
  type CanvasTreeDropHint,
} from '../features/cardCreation';
import { createCanvasImageEditing } from '../features/imageEditing';
import { createCanvasSearch } from '../features/canvasSearch';
import { createCanvasDocumentConversion } from '../features/documentConversion';
import { installCanvasWheelSuggestion } from '../features/materialSetting';
import type { CanvasDocumentDetailPort } from '../features/documentDetail';
import { readCanvasClipboard } from '../adapters/readCanvasSelectionContext';
import { createCanvasDocumentPort } from '../adapters/createCanvasDocumentPort';
import { subscribeCanvasRestored } from '../adapters/subscribeCanvasRestored';
import { createCanvasAgentReviewPort } from '../adapters/createCanvasAgentReviewPort';
import { createCanvasCardMediaPort } from '../adapters/createCanvasCardMediaPort';
import { openCanvasRasterMemory } from '../adapters/createCanvasRasterMemoryStorage';
import { createCanvasCardCreationPort } from '../adapters/createCanvasCardCreationPort';
import { createCanvasArrangementPort } from '../adapters/createCanvasArrangementPort';
import { createCanvasDocumentConversionPort } from '../adapters/createCanvasDocumentConversionPort';
import { readCanvasTags } from '../adapters/readCanvasTags';
import { createCanvasSurface } from './createCanvasSurface';
import { canvasCardContentPorts } from './canvasCardContentPorts';
import type { CanvasViewportInsets } from '../kernel/navigation';

export interface CanvasPageHosts {
  readonly surface?: HTMLElement;
  readonly stage: HTMLElement;
  readonly editor: HTMLElement;
  readonly staging: HTMLElement;
  readonly descriptionId: string;
  readonly readChromeInsets: () => CanvasViewportInsets;
  readonly chromeReady?: Promise<void>;
}

/** 页面持有的界面状态：装配只通过这些回调写回，不另存一份。 */
export interface CanvasPageCallbacks {
  /** 页面动作的统一入口：先清掉旧错误，出错时显示在底部状态区。 */
  readonly run: (action: () => Promise<unknown> | undefined) => Promise<void>;
  readonly report: (error: unknown) => void;
  readonly clearFailure: () => void;
  readonly showImage: (asset: DocumentImageAsset) => void;
  readonly openLockedText: (id: CanvasCardId) => void;
  readonly dropHint: (hint: CanvasTreeDropHint | null) => void;
}

export interface CanvasPageParts {
  readonly surface: Awaited<ReturnType<typeof createCanvasSurface>>;
  readonly content: CanvasCardContent;
  readonly review: ReturnType<typeof createCanvasAgentReview>;
  readonly creation: ReturnType<typeof createCanvasCardCreation>;
  readonly imageEditing: ReturnType<typeof createCanvasImageEditing>;
  readonly search: ReturnType<typeof createCanvasSearch>;
  readonly conversion: ReturnType<typeof createCanvasDocumentConversion>;
  readonly wheelSuggestion: ReturnType<typeof installCanvasWheelSuggestion>;
  readonly detailPort: CanvasDocumentDetailPort;
  readonly detailProjectId: string | null;
}

/**
 * 画布页的装配：内容 owner 与卡面记忆先于组合根打开，表面就绪后再挂审阅、文档详情、新建、改图、搜索与媒体输入。
 * `dispose` 可以在任何时刻调用：表面还没就绪时，就绪后立即关掉、不交给页面；关闭顺序先停输入与订阅，最后释放表面与内容。
 */
export function openCanvasPage(
  documentId: string,
  hosts: CanvasPageHosts,
  callbacks: CanvasPageCallbacks
) {
  let disposed = false,
    // 表面单独记一份：其后的能力装配中途抛错时，页面关闭仍要释放它持有的 WebGL 上下文。
    opened: CanvasPageParts['surface'] | null = null,
    attached: ReturnType<typeof attachCanvasPageParts> | null = null;
  const mediaPort = createCanvasCardMediaPort(),
    content = createCanvasCardContent(documentId, mediaPort),
    // 画布内容还在读取时就开始读上次记住的卡面，卡片一出现就能先画上。
    rasterMemory = openCanvasRasterMemory(documentId, content.prepareReferences);
  const markViewed = (id: CanvasCardId) => {
    void attached?.parts.review.review(id);
  };
  const open = async (): Promise<CanvasPageParts | null> => {
    await rasterMemory.ready;
    const surface = await createCanvasSurface(
      {
        host: hosts.stage,
        editorHost: hosts.editor,
        stagingHost: hosts.staging,
        documentId,
        descriptionId: hosts.descriptionId,
        readChromeInsets: hosts.readChromeInsets,
        chromeReady: hosts.chromeReady,
      },
      {
        document: createCanvasDocumentPort(),
        subscribeRestored: subscribeCanvasRestored,
        arrangement: createCanvasArrangementPort(),
        createEditor: createEmbeddedMarkdownEditor,
        ...canvasCardContentPorts(content),
        rasterMemory,
        readTags: readCanvasTags,
        prepareClipboard: ids => readCanvasClipboard(documentId, ids),
        pasteImages: async (files, point) => {
          if (!attached) throw new CanvasUserError(t('canvas.input.surface.imageNotReady'));
          await attached.parts.creation.importFiles(files, point);
        },
        openCard: async card => {
          if (card.type === 'image') {
            callbacks.showImage(await mediaPort.readImage(documentId, card.data.assetId));
            markViewed(card.id);
          } else await content.open(card, markViewed);
        },
        openLockedText: card => callbacks.openLockedText(card.id),
        cardOpened: markViewed,
        markDirty: dirty => {
          if (getActiveFileSession()?.documentId !== documentId) return;
          markActiveFileDirty(dirty);
          // 卡片失焦、切换选区也会直接落库，不一定经过宿主的保存命令。
          if (!dirty) hideWorkspaceNotification(documentSaveNotificationKey(documentId));
        },
      }
    );
    if (disposed) {
      surface.destroy();
      return null;
    }
    opened = surface;
    attached = attachCanvasPageParts({
      documentId,
      surface,
      content,
      mediaPort,
      hosts,
      callbacks,
    });
    return attached.parts;
  };
  return {
    ready: open(),
    /** 审阅、打开图片等动作把卡标成已看过。 */
    markViewed,
    dispose() {
      disposed = true;
      attached?.detach();
      opened?.destroy();
      content.dispose();
    },
  };
}

/** 表面就绪后挂上的页面能力。创建顺序与各能力订阅 session 的先后有关：审阅最先，媒体输入最后。 */
function attachCanvasPageParts(input: {
  readonly documentId: string;
  readonly surface: CanvasPageParts['surface'];
  readonly content: CanvasCardContent;
  readonly mediaPort: CanvasCardMediaPort;
  readonly hosts: CanvasPageHosts;
  readonly callbacks: CanvasPageCallbacks;
}) {
  const { surface, content, mediaPort, hosts, callbacks } = input;
  const removeReferenceFocus = registerCanvasReferenceFocus(input.documentId, async ids => {
    await surface.select(ids);
    surface.fit(true);
  });
  const review = createCanvasAgentReview(surface.session, createCanvasAgentReviewPort(), {
    beforeMutation: surface.prepareMutation,
  });
  const detailPort: CanvasDocumentDetailPort = {
    mount: mountDocumentPreview,
    prepare: surface.prepareDetail,
    visible: surface.setDetailVisible,
    navigate: surface.navigate,
    press: surface.press,
    focus: surface.focus,
    context: (id, client) => surface.openContext(id, client),
  };
  const wheelSuggestion = installCanvasWheelSuggestion(hosts.stage);
  const creation = createCanvasCardCreation(
    surface.session,
    createCanvasCardCreationPort(),
    size => surface.placeInView(size),
    surface.select
  );
  const imageEditing = createCanvasImageEditing(surface.session, {
    readImage: mediaPort.readImage,
    prepare: creation.prepare,
  });
  const search = createCanvasSearch(
    surface.session,
    () => ({ documentTitles: content.documentTitles(), tags: surface.tags.state.names.value }),
    ids => void callbacks.run(() => surface.focusElements(ids))
  );
  const conversion = createCanvasDocumentConversion(
    surface.session,
    createCanvasDocumentConversionPort()
  );
  const removeMediaInput = installCanvasMediaInput({
    surface: hosts.surface,
    stage: hosts.stage,
    editor: hosts.editor,
    creation,
    content,
    captureInsertion: surface.captureInsertion,
    worldPoint: surface.worldPoint,
    canWrite: () => !surface.readonly.value,
    report: callbacks.report,
    clearFailure: callbacks.clearFailure,
    hint: callbacks.dropHint,
    takeTriggeredPastePoint: () => surface.clipboard.takeTriggeredPastePoint(),
  });
  const parts: CanvasPageParts = {
    surface,
    content,
    review,
    creation,
    imageEditing,
    search,
    conversion,
    wheelSuggestion,
    detailPort,
    detailProjectId: mediaPort.projectId(),
  };
  return {
    parts,
    /** 表面与内容之外的部分；先停输入与订阅，再结束各能力。 */
    detach() {
      wheelSuggestion.dispose();
      removeReferenceFocus();
      removeMediaInput();
      imageEditing.dispose();
      conversion.dispose();
      creation.dispose();
      review.dispose();
    },
  };
}

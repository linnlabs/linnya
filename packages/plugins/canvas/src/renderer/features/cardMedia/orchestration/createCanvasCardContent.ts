import type { DocumentPreviewResult } from '@app/schemas';
import type {
  CanvasCardContent,
  CanvasCardMediaPort,
  CanvasDocumentCard,
} from '../definitions/cardMedia';
import { readCanvasIsDark } from '../../../functions/readCanvasAppearance';
import { createCanvasContentNotifications } from './createCanvasContentNotifications';
import { createCanvasReferenceMetadata } from './createCanvasReferenceMetadata';
import { createCanvasImageSources } from './createCanvasImageSources';
import { createCanvasDocumentPreviews } from './createCanvasDocumentPreviews';
import { canvasReferencedDocuments } from '../functions/canvasReferencedDocuments';
import {
  createInertCanvasText,
  hydrateCanvasDocumentTags,
  hydrateCanvasManagedImages,
  createCanvasImageSurface,
  createCanvasDocumentSurface,
  canvasDocumentPreviewMessage,
} from '../../cardRendering/content';
import { canvasText, CanvasUserError } from '../../localization';

const previewFailure = (status: Parameters<typeof canvasDocumentPreviewMessage>[0]) =>
  new Error(canvasDocumentPreviewMessage(status) || canvasText('canvas.error.documentNotOpenable'));
const hydrateDocumentTags = (
  element: HTMLElement,
  presentations: Parameters<typeof hydrateCanvasDocumentTags>[1],
  typeIcon: CanvasCardMediaPort['typeIcon']
) =>
  hydrateCanvasDocumentTags(
    element,
    presentations,
    canvasText('canvas.error.documentUnavailable'),
    typeIcon ? nodeType => typeIcon(nodeType) : undefined
  );

const MAX_PINNED_PREVIEW_IMAGES = 24;

function createPreviewImagePin(port: CanvasCardMediaPort) {
  const handles = new Map<string, { readonly url: string; readonly release: () => void }>();
  const pending = new Map<string, Promise<string>>();
  let generation = 0;
  const clear = () => {
    generation++;
    pending.clear();
    for (const entry of handles.values()) entry.release();
    handles.clear();
  };
  const acquire = async (
    request: Parameters<CanvasCardMediaPort['previewImage']>[0]
  ): Promise<{ readonly url: string; readonly release: () => void }> => {
    const key = JSON.stringify([
      request.projectId,
      request.documentId,
      request.source,
      request.maxEdgePx,
    ]);
    const existing = handles.get(key);
    if (existing) {
      handles.delete(key);
      handles.set(key, existing);
      return { url: existing.url, release() {} };
    }
    const inflight = pending.get(key);
    if (inflight) return { url: await inflight, release() {} };
    const token = generation;
    const task = port
      .previewImage(request)
      .then(handle => {
        if (token !== generation) {
          handle.release();
          return handle.url;
        }
        while (handles.size >= MAX_PINNED_PREVIEW_IMAGES) {
          const oldest = handles.entries().next().value;
          if (!oldest) break;
          handles.delete(oldest[0]);
          oldest[1].release();
        }
        handles.set(key, handle);
        return handle.url;
      })
      .finally(() => {
        if (pending.get(key) === task) pending.delete(key);
      });
    pending.set(key, task);
    return { url: await task, release() {} };
  };
  return { acquire, clear };
}

/** 文档卡的卡面：正式预览的标题、封面或正文首屏。 */
function createDocumentCardSurface(
  card: CanvasDocumentCard,
  result: DocumentPreviewResult,
  port: CanvasCardMediaPort,
  raster: {
    readonly signal: AbortSignal;
    readonly scale: number;
    readonly acquirePreviewImage: CanvasCardMediaPort['previewImage'];
  }
) {
  const body = result.content?.detail;
  const icon = result.nodeType ? (port.typeIcon?.(result.nodeType) ?? null) : null;
  const projectId = port.projectId();
  if (!projectId) throw new CanvasUserError(canvasText('canvas.error.projectMissingForCards'));
  return createCanvasDocumentSurface(
    {
      title: result.title,
      status: result.status,
      summary: result.content?.summary,
      image: result.content?.image?.dataUri,
      ...(body ? { body } : {}),
      ...(result.content?.overview === 'thumbnail' ? { thumbnail: true } : {}),
      ...(icon ? { icon } : {}),
      referenceTypeIcon: nodeType => port.typeIcon?.(nodeType) ?? null,
    },
    {
      document,
      card: {
        documentId: card.data.documentId,
        width: card.width,
        height: card.height,
        color: card.color,
      },
      signal: raster.signal,
      theme: readCanvasIsDark() ? 'dark' : 'light',
      // 卡面只排首屏：只取首屏里的图片，档位跟随出图倍率，放大后重新出图时取更大的一档。
      images: {
        scale: raster.scale,
        acquire: request =>
          raster.acquirePreviewImage({
            documentId: card.data.documentId,
            projectId,
            source: request.source,
            maxEdgePx: request.maxEdgePx,
          }),
      },
    }
  );
}

/** 内容投影只持有有界资源缓存；文档与图片的持久身份仍归各自owner。 */
export function createCanvasCardContent(
  documentId: string,
  port: CanvasCardMediaPort
): CanvasCardContent {
  const metadata = createCanvasReferenceMetadata(port);
  const images = createCanvasImageSources(documentId, port);
  const prepareText: CanvasCardContent['prepareText'] = async (content, signal) => {
    const fragment = createInertCanvasText(content, document);
    const assets: Record<string, string> = {};
    await Promise.all(
      Array.from(fragment.querySelectorAll('img'), async img => {
        const assetId = img.getAttribute('data-asset-id');
        if (assetId) assets[assetId] = await images.read(assetId);
      })
    );
    signal.throwIfAborted();
    hydrateCanvasManagedImages(fragment, assets);
    return fragment;
  };
  const previewImages = createPreviewImagePin(port);
  const notifications = createCanvasContentNotifications();
  const changed = notifications.changed;
  const previews = createCanvasDocumentPreviews(port, metadata, changed);
  const stopMetadata = metadata.subscribe(change => {
    if (change.kind === 'invalidated') {
      previewImages.clear();
      notifications.invalidate();
    } else changed(change.kind === 'failed' ? change.error : null);
    previews.refresh();
  });
  return {
    prepareText,
    stageImage: images.stage,
    releaseStagedImages: images.release,
    resolveImageSource: images.resolve,
    async create(card, signal, scale) {
      signal.throwIfAborted();
      const element = document.createElement('div');
      element.className = 'markdown-document-content canvas-card-content';
      if (card.type === 'text') {
        const fragment = await prepareText(card.data.content, signal);
        const presentations: Record<string, { title: string; nodeType: string | null }> = {};
        await Promise.all(
          canvasReferencedDocuments(card).map(async id => {
            const reference = await metadata.read(id);
            if (
              (reference.status === 'available' || reference.status === 'plugin_unavailable') &&
              reference.title
            )
              presentations[id] = { title: reference.title, nodeType: reference.nodeType };
          })
        );
        signal.throwIfAborted();
        element.append(fragment);
        hydrateDocumentTags(element, presentations, port.typeIcon);
      }
      if (card.type === 'image') {
        const source = await images.read(card.data.assetId);
        signal.throwIfAborted();
        return createCanvasImageSurface(card, source, document);
      }
      if (card.type === 'document') {
        const result = await previews.read(card);
        signal.throwIfAborted();
        return createDocumentCardSurface(card, result, port, {
          signal,
          scale,
          acquirePreviewImage: previewImages.acquire,
        });
      }
      return element;
    },
    async open(card, opening) {
      if (card.type !== 'document') return;
      const result = await previews.read(card);
      if (result.status !== 'ready' || !result.nodeType) throw previewFailure(result.status);
      // 身份已通过正式预览复核；在导航卸载当前表面前通知调用方记录已查看。
      opening?.(card.id);
      await port.openDocument(card.data.documentId, result.nodeType, result.title);
    },
    documentTitles: metadata.titles,
    async documentIcon(card) {
      if (card.type !== 'document') return null;
      const result = await previews.read(card);
      return result.nodeType ? (port.typeIcon?.(result.nodeType) ?? null) : null;
    },
    contentIdentity: card => ({ scope: metadata.key(card), revision: previews.key(card) }),
    referencesVisible: metadata.visible,
    references: canvasReferencedDocuments,
    prepareReferences(documentIds) {
      // 这里只是抢跑；读取失败由随后正式的 refreshReferences 重读并报告。
      for (const id of documentIds) void metadata.read(id).catch(() => undefined);
    },
    loading: card => card.type === 'document' && previews.loading(card),
    refreshReferences: async cards => {
      previews.setCards(cards);
      await metadata.refresh(cards);
    },
    refreshVisible: previews.refreshVisible,
    thumbnailCards: previews.thumbnails,
    retry: previews.retry,
    subscribe: notifications.subscribe,
    dispose() {
      notifications.dispose();
      stopMetadata();
      metadata.dispose();
      previews.dispose();
      previewImages.clear();
      images.dispose();
    },
  };
}

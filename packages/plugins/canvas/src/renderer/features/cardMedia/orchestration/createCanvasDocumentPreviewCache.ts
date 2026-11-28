import type { CanvasCard, CanvasCardId } from '@plugin/canvas/shared';
import {
  CANVAS_DOCUMENT_PREVIEW_CACHE_BYTES,
  CANVAS_DOCUMENT_PREVIEW_CACHE_ENTRIES,
  type CanvasDocumentPreviewCacheEntry,
  type CanvasDocumentPreviewPresentation,
  type CanvasDocumentPreviewCacheWrite,
} from '../definitions/cardMedia';
import { estimateCanvasPreviewBytes } from '../functions/estimateCanvasPreviewBytes';

/** 预览载荷有界缓存与缩略资格共用一份正式结果；重试只清载荷，不猜测新资格。 */
export function createCanvasDocumentPreviewCache(
  readAuthorization: (documentId: string) => number
) {
  const cache = new Map<string, CanvasDocumentPreviewCacheEntry>();
  const presentations = new Map<string, CanvasDocumentPreviewPresentation>();
  let bytes = 0;
  const clearResults = () => {
    cache.clear();
    bytes = 0;
  };
  return {
    has: (identity: string) => cache.has(identity),
    read(identity: string) {
      const cached = cache.get(identity);
      if (!cached) return undefined;
      cache.delete(identity);
      cache.set(identity, cached);
      return cached.result;
    },
    remember(input: CanvasDocumentPreviewCacheWrite) {
      const { identity, documentId, authorization, result } = input;
      presentations.set(documentId, {
        authorization,
        keep: result.status === 'ready' && result.content?.overview === 'thumbnail',
        revision: `${result.status}:${result.content?.revisionKey ?? ''}`,
      });
      // DTO 携带正式正文及内联图片；预算计算整个载荷，不能只计封面和摘要。
      const size = estimateCanvasPreviewBytes(result);
      if (size > CANVAS_DOCUMENT_PREVIEW_CACHE_BYTES) return;
      while (
        cache.size &&
        (cache.size >= CANVAS_DOCUMENT_PREVIEW_CACHE_ENTRIES ||
          bytes + size > CANVAS_DOCUMENT_PREVIEW_CACHE_BYTES)
      ) {
        const oldest = cache.entries().next().value;
        if (!oldest) break;
        cache.delete(oldest[0]);
        bytes -= oldest[1].bytes;
      }
      cache.set(identity, { result, bytes: size });
      bytes += size;
    },
    setCards(cards: readonly CanvasCard[]) {
      const ids = new Set(
        cards.flatMap(card => (card.type === 'document' ? [card.data.documentId] : []))
      );
      for (const id of presentations.keys()) if (!ids.has(id)) presentations.delete(id);
    },
    key(card: CanvasCard) {
      return card.type === 'document'
        ? (presentations.get(card.data.documentId)?.revision ?? '')
        : '';
    },
    thumbnails(cards: readonly CanvasCard[]): ReadonlySet<CanvasCardId> {
      return new Set(
        cards.flatMap(card => {
          if (card.type !== 'document') return [];
          const presentation = presentations.get(card.data.documentId);
          // 正文修改不换授权世代：改稿后新封面出来之前，远景仍保留原来的缩略图。
          return presentation?.keep &&
            presentation.authorization === readAuthorization(card.data.documentId)
            ? [card.id]
            : [];
        })
      );
    },
    clearResults,
    dispose() {
      clearResults();
      presentations.clear();
    },
  };
}

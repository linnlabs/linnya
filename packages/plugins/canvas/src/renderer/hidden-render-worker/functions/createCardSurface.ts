import { createMarkdownDocumentFragment } from '@linnya/markdown-document-core/readonly';
import { documentPreviewImageSourceKey, JsonValueSchema } from '@app/schemas';
import type { CanvasCard, CanvasTextDocument } from '../../../shared';
import type { CanvasWorkerRequest, CanvasRenderRequest } from '../../../shared/rendering';
import {
  hydrateCanvasManagedImages,
  hydrateCanvasDocumentTags,
  installCanvasCardInk,
  createCanvasImageSurface,
  createCanvasDocumentSurface,
  projectCanvasDocumentSurface,
} from '../../features/cardRendering/content';

export async function createCardSurface(
  card: CanvasCard,
  request: CanvasRenderRequest,
  signal = new AbortController().signal,
  scale = request.dpr
): Promise<HTMLElement> {
  const element = await createSurfaceElement(card, request, signal, scale);
  if (card.type !== 'document') {
    element.classList.add('markdown-document-content', 'canvas-card-content');
    installTypography(element, request);
  }
  if (card.type !== 'document') installCanvasCardInk(element, card.color, request.theme === 'dark');
  if (card.type === 'text') appendCardText(element, card.data.content, request);
  return element;
}

export function appendCardText(
  element: HTMLElement,
  content: CanvasTextDocument,
  request: CanvasWorkerRequest
): void {
  // 普通文档里的 img 即使未挂载也会加载占位地址。先在模板的惰性文档中核对并替换全部图片，缺图时整段正文都不接入窗口。
  const inertDocument = element.ownerDocument.createElement('template').content.ownerDocument;
  const fragment = createMarkdownDocumentFragment(JsonValueSchema.parse(content), inertDocument);
  hydrateCanvasManagedImages(fragment, request.assets);
  element.append(fragment);
  hydrateCanvasDocumentTags(element, request.documents);
}

async function createSurfaceElement(
  card: CanvasCard,
  request: CanvasRenderRequest,
  signal: AbortSignal,
  scale: number
): Promise<HTMLElement> {
  if (card.type === 'image') {
    const source = request.assets[card.data.assetId];
    if (!source) throw new Error('resource_unavailable');
    return createCanvasImageSurface(card, source, document);
  }
  if (card.type === 'document') {
    const bodyImages = request.documents[card.data.documentId]?.bodyImages;
    return createCanvasDocumentSurface(
      projectCanvasDocumentSurface(request.documents[card.data.documentId]),
      {
        document,
        card: {
          documentId: card.data.documentId,
          width: card.width,
          height: card.height,
          color: card.color,
        },
        signal,
        theme: request.theme,
        // 隐藏窗口没有取图通道：正文图片的字节随请求内联，只有一档，按来源取用。
        ...(bodyImages
          ? {
              images: {
                scale,
                acquire: async ({ source }) => {
                  const url = bodyImages[documentPreviewImageSourceKey(source)];
                  if (!url) throw new Error('resource_unavailable');
                  return { url, release: () => undefined };
                },
              },
            }
          : {}),
      }
    );
  }
  const element = document.createElement('div');
  element.style.cssText =
    'box-sizing:border-box;padding:16px 18px 17px;width:100%;overflow-wrap:anywhere';
  return element;
}

export function installTypography(element: HTMLElement, request: CanvasWorkerRequest): void {
  element.style.fontFamily = request.fontFamily;
  element.style.fontSize = `${request.fontSize}px`;
  element.style.lineHeight = '1.58';
  element.style.color = request.theme === 'dark' ? '#e8e9e3' : '#252c27';
  element.style.setProperty('--editor-body-font-size', `${request.fontSize}px`);
  element.style.setProperty('--editor-body-line-height', '1.58');
}

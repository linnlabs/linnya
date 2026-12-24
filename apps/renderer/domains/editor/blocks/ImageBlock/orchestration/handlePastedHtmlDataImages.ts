import type { EditorView } from '@tiptap/pm/view';
import {
  MANAGED_IMAGE_CONTAINER_SELECTOR,
  TABLE_CELL_SELECTOR,
  buildEmbeddedImageFigureElement,
  extractConsumableFigureCaption,
  hasEmbeddableDataImagesOutsideTable,
  normalizeSingleLineImageText,
  parseEmbeddableDataImageUrl,
  parsePositiveImageDimension,
} from '../functions/pastedHtmlImages';
import { embedImageBytesForCurrentDocument, getCurrentDocumentNodeId } from './embedAndInsertImage';

function isSelectionInCodeOrTableCell(view: EditorView): boolean {
  const { $from } = view.state.selection;
  if ($from.parent.type.spec.code) return true;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const name = $from.node(depth).type.name;
    if (name === 'tableCell' || name === 'tableHeader') return true;
  }
  return false;
}

/**
 * 拦截包含可嵌入 data:image URI 的 HTML 粘贴：
 * 将本地字节写入当前文档私有媒体目录（media://load/doc-image/...），再交回 ProseMirror 粘贴管线，
 * 避免 base64 进入正文或落成空图片块；嵌入失败的图片继续由 transformPastedHTML 降级为说明文字。
 */
export function handlePastedHtmlDataImages(
  view: EditorView,
  event: { readonly clipboardData: Pick<DataTransfer, 'getData'> | null; preventDefault(): void },
): boolean {
  if (isSelectionInCodeOrTableCell(view)) return false;
  const html = event.clipboardData?.getData('text/html') ?? '';
  if (!hasEmbeddableDataImagesOutsideTable(html)) return false;

  event.preventDefault();

  void (async () => {
    const documentNodeId = await getCurrentDocumentNodeId();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const candidates = Array.from(doc.body.querySelectorAll('img'));

    for (const img of candidates) {
      if (!img.isConnected) continue;
      if (img.closest(TABLE_CELL_SELECTOR) || img.closest('pre, code')) continue;
      if (img.closest(MANAGED_IMAGE_CONTAINER_SELECTOR)) continue;

      const decoded = parseEmbeddableDataImageUrl(img.getAttribute('src'));
      if (!decoded) continue;

      const alt = normalizeSingleLineImageText(img.getAttribute('alt'));
      const title = normalizeSingleLineImageText(img.getAttribute('title'));
      const embedded = await embedImageBytesForCurrentDocument({
        bytes: decoded.bytes,
        ext: decoded.ext,
        fileName: alt ? `${alt}.${decoded.ext}` : `pasted-image.${decoded.ext}`,
      });
      if (!embedded) continue;

      const figure = img.closest('figure');
      const figureCaption = figure ? extractConsumableFigureCaption(figure, img) : { caption: '', figcaption: null };
      if (figure && figureCaption.figcaption) {
        const embeddedFigure = buildEmbeddedImageFigureElement(doc, {
          src: embedded.locator,
          alt,
          title,
          caption: figureCaption.caption,
          width: parsePositiveImageDimension(img.getAttribute('width')),
          height: parsePositiveImageDimension(img.getAttribute('height')),
        });
        figure.replaceWith(embeddedFigure);
      } else {
        // 保留 <img> 元素只替换受管地址，避免把 <figure> 塞进 <p> 触发 HTML5 闭合产生多余空段。
        img.setAttribute('src', embedded.locator);
        if (alt) img.setAttribute('alt', alt);
        if (title) img.setAttribute('title', title);
      }
    }

    // 图片写入期间用户可能还在打字，内容照样粘到现在的光标处，否则整段粘贴会悄悄消失。
    // 只有已经换了文档才放弃：图片属于原来那篇，粘过去就串了。
    if (view.isDestroyed || await getCurrentDocumentNodeId() !== documentNodeId) return;
    view.pasteHTML(doc.body.innerHTML);
  })().catch(error => {
    console.error('[ImageHtmlPaste] 粘贴 data:image 嵌入失败，文档未改动', error);
  });

  return true;
}

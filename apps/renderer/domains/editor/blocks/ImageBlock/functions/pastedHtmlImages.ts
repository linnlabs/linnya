import { MarkdownImageCaptionSchema } from '@app/schemas';
import { describeUnavailableMarkdownImage } from '@linnya/markdown-document-core/block-event-admission';
import { remoteImageUrl } from '@/shared/utils/remoteImage';

const MANAGED_IMAGE_SRC_RE = /^media:\/\/load\/(?:doc-image|asset-image)\/[A-Za-z0-9_-]+$/u;
export const MANAGED_IMAGE_CONTAINER_SELECTOR =
  'figure[data-type="image-block"], div[data-node-type="imageBlock"], div[data-type="image-block"]';
export const TABLE_CELL_SELECTOR = 'td, th, [data-type="tableCell"], [data-type="tableHeader"]';

const EMBEDDABLE_DATA_IMAGE_MIME_TO_EXT: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
};

export interface DecodedDataImage {
  readonly bytes: ArrayBuffer;
  readonly ext: string;
  readonly mimeType: string;
}

export interface EmbeddedImageFigureAttrs {
  readonly src: string;
  readonly alt: string;
  readonly title: string;
  readonly caption: string;
  readonly width: number | null;
  readonly height: number | null;
}

/** 仅允许 Linnya 受管文档图片地址直接解析为 imageBlock，杜绝外部地址或空地址落入图片块。 */
export function isManagedImageBlockSrc(src: string | null | undefined): boolean {
  if (typeof src !== 'string') return false;
  return MANAGED_IMAGE_SRC_RE.test(src.trim());
}

/** 归一化单行图片文字（alt / title / figcaption）。 */
export function normalizeSingleLineImageText(value: string | null | undefined): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s*[\r\n]+\s*/gu, ' ').trim();
}

/** 解析正整数像素尺寸属性，无效值返回 null。 */
export function parsePositiveImageDimension(value: string | null | undefined): number | null {
  if (typeof value !== 'string') return null;
  const parsed = Number.parseInt(value.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * 解析剪贴板 HTML 中可直接嵌入文档私有目录的 data:image URI。
 * 仅接受 mediaService 允许的图片格式，不触发任何网络请求。
 */
export function parseEmbeddableDataImageUrl(src: string | null | undefined): DecodedDataImage | null {
  if (typeof src !== 'string') return null;
  const trimmed = src.trim();
  if (!/^data:/iu.test(trimmed)) return null;
  const commaIndex = trimmed.indexOf(',');
  if (commaIndex === -1) return null;

  const header = trimmed.slice(5, commaIndex);
  const payload = trimmed.slice(commaIndex + 1);
  if (!payload) return null;

  const headerParts = header.split(';').map(part => part.trim().toLowerCase()).filter(Boolean);
  const mimeType = headerParts[0] ?? '';
  const ext = EMBEDDABLE_DATA_IMAGE_MIME_TO_EXT[mimeType];
  if (!ext) return null;

  const isBase64 = headerParts.slice(1).includes('base64');
  if (isBase64) {
    const compact = payload.replace(/\s+/gu, '');
    if (!compact || !/^[A-Za-z0-9+/]*={0,2}$/u.test(compact)) return null;
    try {
      const binary = atob(compact);
      if (binary.length === 0) return null;
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return { bytes: bytes.buffer, ext, mimeType };
    } catch {
      return null;
    }
  }

  try {
    const decoded = decodeURIComponent(payload);
    const bytes = new TextEncoder().encode(decoded);
    if (bytes.byteLength === 0) return null;
    return { bytes: bytes.buffer, ext, mimeType };
  } catch {
    return null;
  }
}

/**
 * 判断剪贴板 HTML 是否仅包装了一张或多张图片（典型场景：浏览器右键“复制图片”同时携带图片文件与裸 img HTML）。
 * 含表格或正文文字时返回 false，避免误拦截 Excel 表格快照或网页图文选区。
 */
export function isImageOnlyClipboardHtml(html: string): boolean {
  if (!html || !/<img\b/iu.test(html)) return false;
  if (/<table\b/iu.test(html)) return false;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const images = doc.body.querySelectorAll('img');
  if (images.length === 0) return false;
  if (doc.body.querySelector('table')) return false;
  return (doc.body.textContent ?? '').trim().length === 0;
}

/** 判断元素是否属于已受管的 Linnya 图片块容器（且地址合法）。 */
function isManagedImageContainer(element: Element): boolean {
  const container = element.closest(MANAGED_IMAGE_CONTAINER_SELECTOR);
  if (!container) return false;
  const innerImg = container.querySelector('img');
  const src = innerImg?.getAttribute('src') ?? container.getAttribute('data-src') ?? '';
  return isManagedImageBlockSrc(src);
}

/** 判断 HTML 中是否存在可嵌入的表格外 data:image 图片。 */
export function hasEmbeddableDataImagesOutsideTable(html: string): boolean {
  if (!html || !/data:image\//iu.test(html) || !/<img\b/iu.test(html)) return false;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const img of doc.body.querySelectorAll('img')) {
    if (img.closest(TABLE_CELL_SELECTOR) || img.closest('pre, code')) continue;
    if (isManagedImageContainer(img)) continue;
    if (parseEmbeddableDataImageUrl(img.getAttribute('src'))) return true;
  }
  return false;
}

/** 构造可供 ImageBlock.parseHTML 完整还原的受管图片块 DOM。 */
export function buildEmbeddedImageFigureElement(
  ownerDocument: Document,
  attrs: EmbeddedImageFigureAttrs,
): HTMLElement {
  const figure = ownerDocument.createElement('figure');
  figure.setAttribute('data-type', 'image-block');
  figure.setAttribute('data-node-type', 'imageBlock');
  figure.setAttribute('data-src', attrs.src);
  if (attrs.alt) figure.setAttribute('data-alt', attrs.alt);
  if (attrs.title) figure.setAttribute('data-title', attrs.title);
  if (attrs.caption) figure.setAttribute('data-caption', attrs.caption);

  const img = ownerDocument.createElement('img');
  img.setAttribute('src', attrs.src);
  if (attrs.alt) img.setAttribute('alt', attrs.alt);
  if (attrs.title) img.setAttribute('title', attrs.title);
  if (attrs.width !== null) img.setAttribute('width', String(attrs.width));
  if (attrs.height !== null) img.setAttribute('height', String(attrs.height));
  figure.append(img);
  return figure;
}

/**
 * 若 <figure> 仅包着一张刚嵌入的图片且 <figcaption> 为无链接的合规单行题注，
 * 将其提升为 imageBlock 的 caption，避免粘贴后出现重复段落；超长或含链接的题注保留为正文段落。
 */
export function extractConsumableFigureCaption(
  figure: Element,
  img: HTMLImageElement,
): { readonly caption: string; readonly figcaption: Element | null } {
  if (figure.querySelectorAll('img').length !== 1) return { caption: '', figcaption: null };
  if (img.closest('a[href]')) return { caption: '', figcaption: null };
  const figcaption = figure.querySelector('figcaption');
  if (!figcaption || figcaption.querySelector('a[href]')) return { caption: '', figcaption: null };
  const text = normalizeSingleLineImageText(figcaption.textContent);
  if (!text || !MarkdownImageCaptionSchema.safeParse(text).success) {
    return { caption: '', figcaption: null };
  }
  return { caption: text, figcaption };
}

function hasVisibleNonImageText(anchor: Element): boolean {
  const clone = anchor.cloneNode(true) as Element;
  for (const img of clone.querySelectorAll('img')) img.remove();
  return (clone.textContent ?? '').trim().length > 0;
}

function createLinkElement(ownerDocument: Document, href: string, text: string): HTMLAnchorElement {
  const link = ownerDocument.createElement('a');
  link.setAttribute('href', href);
  link.textContent = text;
  return link;
}

function describeNonManagedImage(rawSrc: string, label: string): {
  readonly text: string;
  readonly href: string | null;
} {
  const remoteUrl = remoteImageUrl(rawSrc);
  if (remoteUrl) {
    return describeUnavailableMarkdownImage({ src: remoteUrl, caption: label });
  }
  // data: 或空地址不能当文件名截出伪后缀（如 "png"），只保留有效说明文字。
  if (!rawSrc || /^data:/iu.test(rawSrc)) {
    return { text: label, href: null };
  }
  const normalizedSrc = rawSrc.replace(/\\/gu, '/');
  return describeUnavailableMarkdownImage({ src: normalizedSrc, caption: label });
}

function unwrapEmptyFigureWrapper(figure: Element, ownerDocument: Document): void {
  const figcaption = figure.querySelector('figcaption');
  if (!figcaption) return;
  const p = ownerDocument.createElement('p');
  p.append(...Array.from(figcaption.childNodes));
  figcaption.replaceWith(p);
}

/**
 * 将粘贴 HTML 中不允许直接成为 imageBlock 的图片按产品规则转换为链接或说明文字：
 * - 远程图片（http/https/协议相对）→ 可点链接（优先使用说明文字，外层已有链接时保留外层链接）
 * - 本地 file://、无效 data:、无 src、表内图片 → 说明文字或文件名（无内容则清理，不留空图片块）
 * - 已受管的 media://load/(doc-image|asset-image)/... 图片原样保留，交由 ImageBlock.parseHTML 解析
 */
export function transformPastedHtmlImages(html: string): string {
  if (
    typeof html !== 'string' ||
    html.length === 0 ||
    (!/<img\b/iu.test(html) &&
      !/data-type=["']image-block["']/iu.test(html) &&
      !/data-node-type=["']imageBlock["']/iu.test(html))
  ) {
    return html;
  }

  const doc = new DOMParser().parseFromString(html, 'text/html');

  // 清除空的或未受管的 image-block 容器标记，避免 ImageBlock.parseHTML 误建空图片块。
  for (const container of Array.from(doc.body.querySelectorAll(MANAGED_IMAGE_CONTAINER_SELECTOR))) {
    const innerImg = container.querySelector('img');
    const src = innerImg?.getAttribute('src') ?? container.getAttribute('data-src') ?? '';
    if (!isManagedImageBlockSrc(src)) {
      container.removeAttribute('data-type');
      container.removeAttribute('data-node-type');
    }
  }

  for (const img of Array.from(doc.body.querySelectorAll('img'))) {
    if (!img.isConnected) continue;
    if (img.closest('pre, code')) continue;
    if (isManagedImageContainer(img)) continue;

    const rawSrc = (img.getAttribute('src') ?? '').trim();
    const alt = normalizeSingleLineImageText(img.getAttribute('alt'));
    const title = normalizeSingleLineImageText(img.getAttribute('title'));
    const label = alt || title;
    const inTableCell = Boolean(img.closest(TABLE_CELL_SELECTOR));

    // 表格外的受管图片直接交给 ImageBlock.parseHTML。
    if (isManagedImageBlockSrc(rawSrc) && !inTableCell) {
      continue;
    }

    const anchor = img.closest('a[href]');
    if (anchor) {
      const outerHref = remoteImageUrl(anchor.getAttribute('href'));
      const hasSiblingText = hasVisibleNonImageText(anchor);
      if (outerHref) {
        if (hasSiblingText) {
          if (label) img.replaceWith(doc.createTextNode(label));
          else img.remove();
        } else {
          img.replaceWith(doc.createTextNode(label || outerHref));
        }
      } else {
        // 外层链接本身无效（如 # 或 javascript:），退回图片自身规则。
        const described = describeNonManagedImage(rawSrc, label);
        if (hasSiblingText) {
          if (described.text) img.replaceWith(doc.createTextNode(described.text));
          else img.remove();
        } else if (described.href) {
          anchor.replaceWith(createLinkElement(doc, described.href, described.text));
        } else if (described.text) {
          anchor.replaceWith(doc.createTextNode(described.text));
        } else {
          anchor.remove();
        }
      }
      continue;
    }

    // 处理普通 <figure> 包裹的图片：在图片无独立 alt 或 alt 与题注相同时，直接用 figcaption 作为说明文字。
    const figure = img.closest('figure');
    if (figure && !inTableCell && figure.querySelectorAll('img').length === 1) {
      const figcaption = figure.querySelector('figcaption');
      const figcaptionText = figcaption && !figcaption.querySelector('a[href]')
        ? normalizeSingleLineImageText(figcaption.textContent)
        : '';
      const described = describeNonManagedImage(rawSrc, label);

      if (figcaption && figcaptionText && (!label || label === figcaptionText)) {
        const p = doc.createElement('p');
        if (described.href) {
          p.append(createLinkElement(doc, described.href, figcaptionText));
        } else {
          p.textContent = figcaptionText;
        }
        figure.replaceWith(p);
        continue;
      }

      if (described.href) {
        const p = doc.createElement('p');
        p.append(createLinkElement(doc, described.href, described.text));
        img.replaceWith(p);
      } else if (described.text) {
        const p = doc.createElement('p');
        p.textContent = described.text;
        img.replaceWith(p);
      } else {
        img.remove();
      }
      unwrapEmptyFigureWrapper(figure, doc);
      continue;
    }

    const described = describeNonManagedImage(rawSrc, label);
    if (described.href) {
      img.replaceWith(createLinkElement(doc, described.href, described.text));
    } else if (described.text) {
      img.replaceWith(doc.createTextNode(described.text));
    } else {
      img.remove();
    }
  }

  return doc.body.innerHTML;
}

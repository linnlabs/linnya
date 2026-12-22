import { describeUnavailableMarkdownImage } from '@linnya/markdown-document-core/block-event-admission';
import {
  isMarkdownFileLocatorCandidate,
  normalizeMarkdownFileLocatorHref,
} from '../features/resource-link/functions/normalizeMarkdownFileLocatorHref';

/** 解析器给出的图片节点；流式中字段可能还不全，缺的按空处理。 */
export function readMarkdownImageNode(node: object): {
  readonly src: string;
  readonly alt: string;
  readonly loading: boolean;
} {
  return {
    src: 'src' in node && typeof node.src === 'string' ? node.src : '',
    alt: 'alt' in node && typeof node.alt === 'string' ? node.alt : '',
    loading: 'loading' in node && node.loading === true,
  };
}

/** 图片换成文字时的文字；估高与链接标题只关心它。 */
export function readMarkdownImageText(node: object): string {
  const { src, alt, loading } = readMarkdownImageNode(node);
  return loading ? '' : describeUnavailableMarkdownImage({ src, caption: alt }).text;
}

export type MarkdownImagePresentation =
  | { readonly kind: 'pending' }
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'web-link'; readonly text: string; readonly href: string }
  | { readonly kind: 'file-link'; readonly title: string; readonly href: string };

/**
 * 回答里的 Markdown 图片在对话里显示成什么。地址从不原样交给 `<img>`：
 * `conversation:` 等地址浏览器不认识，网络图片会在用户没有点开时就发出请求。
 */
export function projectMarkdownImage(image: {
  readonly src: string;
  readonly alt: string;
  /** 流式中地址还没写完。解析器在外层链接里会先给出半截地址，不能拿来显示或打开。 */
  readonly loading: boolean;
  /** 外层已经是链接（徽章）时只留文字，点击仍走外层链接。 */
  readonly insideLink: boolean;
}): MarkdownImagePresentation {
  if (image.loading) return { kind: 'pending' };
  const { text, href } = describeUnavailableMarkdownImage({ src: image.src, caption: image.alt });
  if (image.insideLink) return { kind: 'text', text };
  if (href !== null) return { kind: 'web-link', text, href };
  return isMarkdownFileLocatorCandidate(image.src) && normalizeMarkdownFileLocatorHref(image.src).ok
    ? { kind: 'file-link', title: image.alt, href: image.src }
    : { kind: 'text', text };
}

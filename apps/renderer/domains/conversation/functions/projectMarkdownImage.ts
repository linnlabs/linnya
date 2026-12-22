import type { ConversationFileLocator } from '@app/schemas';
import { describeUnavailableMarkdownImage } from '@linnya/markdown-document-core/block-event-admission';
import type { ParsedNode } from 'stream-markdown-parser';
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
  | { readonly kind: 'file-link'; readonly title: string; readonly href: string }
  | {
      readonly kind: 'conversation-image';
      readonly title: string;
      readonly alt: string;
      readonly href: string;
      readonly locator: ConversationFileLocator;
    };

/**
 * 回答里的 Markdown 图片在对话里显示成什么。地址从不原样交给 `<img>`：
 * `conversation:` 要换成按所属对话读取的媒体地址，网络图片会在用户没有点开时就发出请求。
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
  if (!isMarkdownFileLocatorCandidate(image.src)) return { kind: 'text', text };
  const normalized = normalizeMarkdownFileLocatorHref(image.src);
  if (!normalized.ok) return { kind: 'text', text };
  const link = { title: image.alt, href: image.src };
  return normalized.parsed.kind === 'conversation'
    ? { kind: 'conversation-image', ...link, alt: text, locator: normalized.parsed.locator }
    : { kind: 'file-link', ...link };
}

function readTextLines(node: ParsedNode): readonly string[] | null {
  if (node.type === 'hardbreak') return ['', ''];
  return node.type === 'text' && typeof node.content === 'string' ? node.content.split('\n') : null;
}

/** 一段正文里独占一行的图片。同一行还有文字、链接或另一张图时，都算跟着文字排。 */
export function findStandaloneLineImages(children: readonly ParsedNode[]): ReadonlySet<ParsedNode> {
  const standalone = new Set<ParsedNode>();
  let lineImages: ParsedNode[] = [];
  let lineHasText = false;
  const endLine = () => {
    const [image] = lineImages;
    if (image && lineImages.length === 1 && !lineHasText) standalone.add(image);
    lineImages = [];
    lineHasText = false;
  };
  for (const child of children) {
    const lines = readTextLines(child);
    if (lines) {
      lines.forEach((line, index) => {
        if (index > 0) endLine();
        if (line.trim()) lineHasText = true;
      });
    } else if (child.type === 'image') {
      lineImages.push(child);
    } else {
      lineHasText = true;
    }
  }
  endLine();
  return standalone;
}

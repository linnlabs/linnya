import type { ParsedNode } from 'stream-markdown-parser';
import {
  calculateAnswerImageBoxSize,
  type AnswerImagePlacement,
  type ConversationImageBoxSize,
} from '../../../functions/conversationImageLayout';
import {
  findStandaloneLineImages,
  projectMarkdownImage,
  readMarkdownImageNode,
} from '../../../functions/projectMarkdownImage';
import { readConversationFileImageFact } from '../../../features/resource-link/store/conversationFileImageFacts';

export type AnswerParagraphSegment =
  | { readonly kind: 'image'; readonly heightPx: number }
  | { readonly kind: 'inline'; readonly nodes: readonly ParsedNode[] };

/**
 * 正文图片的估高。位置判断、几何函数和已知尺寸都与 ConversationFileImageNode 用同一份，
 * 图片高度因此是算出来的，不是猜的；没有解析过的图按占位盒算。
 */
export interface AnswerImageEstimator {
  /** 会显示成图片（或占位），不是文字或文件链接。 */
  isDisplayed(node: ParsedNode): boolean;
  /** 把一段正文按独占一行的图片切开。 */
  splitParagraph(children: readonly ParsedNode[], widthPx: number): readonly AnswerParagraphSegment[];
  /** 跟着文字排的图片在文字行高之外多占的高度。 */
  measureInlineExtra(children: readonly ParsedNode[], widthPx: number, lineHeightPx: number): number;
  /** 结果是否依赖过图片事实；依赖过的缓存要随事实变化重算。 */
  hasReadFacts(): boolean;
}

function readChildren(node: ParsedNode): readonly ParsedNode[] {
  return 'children' in node && Array.isArray(node.children) ? node.children : [];
}

/** 按源文本的行收集图片；链接里的图片只有文字，不算。 */
function collectImageLines(children: readonly ParsedNode[]): ParsedNode[][] {
  const lines: ParsedNode[][] = [[]];
  const visit = (node: ParsedNode): void => {
    if (node.type === 'image') lines[lines.length - 1]?.push(node);
    else if (node.type === 'hardbreak' || (node.type === 'text' && typeof node.content === 'string' && node.content.includes('\n'))) lines.push([]);
    else if (node.type !== 'link') readChildren(node).forEach(visit);
  };
  children.forEach(visit);
  return lines;
}

export function createAnswerImageEstimator(conversationId: string | undefined): AnswerImageEstimator {
  let factsRead = false;

  const readBox = (
    node: ParsedNode,
    placement: AnswerImagePlacement,
    widthPx: number,
  ): ConversationImageBoxSize | null => {
    const image = projectMarkdownImage({ ...readMarkdownImageNode(node), insideLink: false });
    if (image.kind !== 'conversation-image') return null;
    factsRead = true;
    const fact = conversationId === undefined ? null : readConversationFileImageFact(conversationId, image.locator);
    if (fact?.kind === 'link') return null;
    return calculateAnswerImageBoxSize(fact?.image ?? null, placement, widthPx);
  };

  return {
    isDisplayed: node => readBox(node, 'inline', 0) !== null,
    splitParagraph(children, widthPx) {
      const standalone = findStandaloneLineImages(children);
      const segments: AnswerParagraphSegment[] = [];
      let nodes: ParsedNode[] = [];
      for (const child of children) {
        const box = standalone.has(child) ? readBox(child, 'line', widthPx) : null;
        if (!box) {
          nodes.push(child);
          continue;
        }
        segments.push({ kind: 'inline', nodes }, { kind: 'image', heightPx: box.heightPx });
        nodes = [];
      }
      return [...segments, { kind: 'inline', nodes }];
    },
    measureInlineExtra(children, widthPx, lineHeightPx) {
      let extra = 0;
      for (const line of collectImageLines(children)) {
        let rowWidth = 0;
        let rowHeight = 0;
        // 一行放不下时后面的图折到下一行；文字占的宽度不计入，少估的部分由真实测量补上。
        for (const image of line) {
          const box = readBox(image, 'inline', widthPx);
          if (!box) continue;
          if (rowWidth > 0 && rowWidth + box.widthPx > widthPx) {
            extra += rowHeight;
            rowWidth = 0;
            rowHeight = 0;
          }
          rowWidth += box.widthPx;
          rowHeight = Math.max(rowHeight, box.heightPx);
        }
        extra += Math.max(rowHeight - lineHeightPx, 0);
      }
      return extra;
    },
    hasReadFacts: () => factsRead,
  };
}

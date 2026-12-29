import {
  parseMarkdownToStructure,
  type CodeBlockNode,
  type DefinitionItemNode,
  type DefinitionListNode,
  type EmojiNode,
  type HeadingNode,
  type LinkNode,
  type ListItemNode,
  type ListNode,
  type ParsedNode,
  type ReferenceNode,
  type TableNode,
} from 'stream-markdown-parser';
import { readMarkdownImageText } from '../../../functions/projectMarkdownImage';
import { readConversationFileImageFactsVersion } from '../../../features/resource-link/store/conversationFileImageFacts';
import {
  createAnswerImageEstimator,
  type AnswerImageEstimator,
} from './answerImageEstimation';
import { createConversationMarkdown } from '../../message/components/stream/createConversationMarkdown';
import { parseMarkdownWithBlockFallback } from '../../message/components/stream/parseMarkdownWithBlockFallback';
import type { BaseMessage, ToolCallMessage } from '../../../types';
import type { EstimationRegistry } from './estimationRegistry';
import {
  READING_FONT_SIZE_PX,
  READING_HEADING_LINE_HEIGHT_RATIO,
  READING_LINE_HEIGHT_PX,
  readingEm,
  readingHeadingFontSizePx,
} from './conversationReadingTypography';
import {
  calculateImageGenerationResultHeight,
  type ImageGenerationSingleRatio,
} from '../../../functions/conversationImageLayout';
import { TextMeasureService } from '../../../../../../../src/features/text-measurement/orchestration/TextMeasureService.js';
import { HeuristicMeasureAdapter } from '../../../../../../../src/features/text-measurement/adapters/HeuristicMeasureAdapter.js';
import { BrowserPretextAdapter } from '../../../../../../../src/features/text-measurement/adapters/BrowserPretextAdapter.js';
import { isRecord, clamp } from '@linnya/foundation';

const POINTS_PER_PIXEL = 72 / 96;
const DEFAULT_ESTIMATION_WIDTH_PX = 720;
const MIN_CONTENT_WIDTH_PX = 220;
const USER_IMAGE_GALLERY_MAX_WIDTH_PX = 384;
const USER_IMAGE_GALLERY_GAP_PX = 4;
const USER_IMAGE_GALLERY_BOTTOM_MARGIN_PX = 4;
/** 回答正文的段落样式：与 `--font-size-prose` / `--line-height-prose` 一致。 */
const READING_STYLE: TextStyleSpec = {
  fontSizePx: READING_FONT_SIZE_PX,
  lineHeightPx: READING_LINE_HEIGHT_PX,
};

const markdown = createConversationMarkdown('conversation-estimation');
const textMeasureService = new TextMeasureService({
  primary: new BrowserPretextAdapter(),
  fallback: new HeuristicMeasureAdapter(),
});

type TextStyleSpec = {
  fontSizePx: number;
  lineHeightPx: number;
};

type ContentHeightKind = 'markdown' | 'plain-user-input';

interface CachedContentHeight {
  content: string;
  height: number;
  containsTable: boolean;
  /** 结果用到过图片尺寸时，记下当时的版本；尺寸变了就重算。没有用到时为 null。 */
  imageFactsVersion: number | null;
}

type ContentAnalysis = Omit<CachedContentHeight, 'content'>;

interface ContentHeightParts {
  estimated: number;
  deterministic: number;
  containsTable: boolean;
}

interface MessageHeightComponents {
  estimatedHeight: number;
  deterministicHeight: number;
  containsTable: boolean;
}

interface MeasuredImageMedia {
  path: string;
  width: number;
  height: number;
}

export interface ConversationMessageLayoutEstimate {
  readonly estimatedHeight: number;
  readonly containsTable: boolean;
}

const MAX_CACHE_BUCKETS_PER_MESSAGE = 8;

/**
 * 消息内容估高缓存。
 *
 * 中文说明：
 * - 对话流式阶段会反复重算最后一个 turn 的 estimatedHeight；
 * - 其中 user_input 在发送后基本不变，如果每个 chunk 都重新解析/测量一遍超长用户输入，
 *   就会把“长请求”变成稳定的主线程开销；
 * - 这里按消息对象弱引用缓存，消息被会话释放后缓存也会自动释放，不需要手动清理。
 */
const contentHeightCache = new WeakMap<BaseMessage, Map<string, CachedContentHeight>>();


function normalizeWidth(widthPx: number | undefined): number {
  if (typeof widthPx !== 'number' || !Number.isFinite(widthPx) || widthPx <= 0) {
    return DEFAULT_ESTIMATION_WIDTH_PX;
  }
  return widthPx;
}

function toLineHeightMultiplier(style: TextStyleSpec): number {
  return style.lineHeightPx / Math.max(style.fontSizePx, 1);
}

function getContentHeightCacheKey(kind: ContentHeightKind, widthPx: number): string {
  return `${kind}:${Math.round(widthPx)}`;
}

function getCachedContentAnalysis(
  message: BaseMessage,
  kind: ContentHeightKind,
  widthPx: number,
  compute: (content: string) => ContentAnalysis,
): CachedContentHeight {
  const content = String(message.content ?? '');
  const key = getContentHeightCacheKey(kind, widthPx);
  const messageCache = contentHeightCache.get(message);
  const cached = messageCache?.get(key);

  if (
    cached
    && cached.content === content
    && (cached.imageFactsVersion === null || cached.imageFactsVersion === readConversationFileImageFactsVersion())
  ) {
    return cached;
  }

  const analysis = compute(content);
  const nextMessageCache = messageCache ?? new Map<string, CachedContentHeight>();
  if (!nextMessageCache.has(key) && nextMessageCache.size >= MAX_CACHE_BUCKETS_PER_MESSAGE) {
    const oldestKey = nextMessageCache.keys().next().value;
    if (typeof oldestKey === 'string') {
      nextMessageCache.delete(oldestKey);
    }
  }
  const nextCached = { content, ...analysis };
  nextMessageCache.set(key, nextCached);
  if (!messageCache) {
    contentHeightCache.set(message, nextMessageCache);
  }
  return nextCached;
}

function measureTextBlockHeight(text: string, widthPx: number, style: TextStyleSpec): number {
  const measurement = textMeasureService.measure({
    paragraphs: [{ text }],
    style: {
      fontSizePt: style.fontSizePx * POINTS_PER_PIXEL,
      lineHeightMultiplier: toLineHeightMultiplier(style),
    },
    box: {
      widthInches: widthPx / 96,
      wrap: 'word',
    },
    sourceKind: 'ui-runtime',
  });
  return measurement.contentHeightInches * 96;
}

function getNodeChildren(node: ParsedNode): ParsedNode[] {
  if ('children' in node && Array.isArray((node as { children?: unknown }).children)) {
    return (node as { children: ParsedNode[] }).children;
  }
  return [];
}

/** images 省略时（如链接文字里）图片一律按文字算，与渲染一致。 */
function extractInlineText(nodes: readonly ParsedNode[], images?: AnswerImageEstimator): string {
  return nodes.map((node) => {
    switch (node.type) {
      case 'text':
        return node.content;
      case 'link':
        return extractInlineText((node as LinkNode).children);
      case 'strong':
      case 'emphasis':
      case 'strikethrough':
      case 'highlight':
      case 'insert':
      case 'subscript':
      case 'superscript':
      case 'paragraph':
      case 'inline':
      case 'blockquote':
      case 'list_item':
      case 'table_cell':
      case 'heading':
        return extractInlineText(getNodeChildren(node), images);
      case 'inline_code':
        return node.code;
      case 'math_inline':
      case 'math_block':
        return node.content;
      case 'hardbreak':
        return '\n';
      case 'image':
        return images?.isDisplayed(node) ? '' : readMarkdownImageText(node);
      case 'reference':
        return `[${(node as ReferenceNode).id}]`;
      case 'emoji':
        return (node as EmojiNode).markup;
      default:
        return '';
    }
  }).join('');
}

/** 一段行内内容的高度：文字按原来的方式测，显示出来的图片按与渲染相同的几何另加。 */
function estimateInlineHeight(
  children: readonly ParsedNode[],
  widthPx: number,
  style: TextStyleSpec,
  images: AnswerImageEstimator,
): number {
  // 首尾换行来自紧挨着的独占行图片，不是空行。
  const text = extractInlineText(children, images).replace(/^\n|\n$/gu, '');
  const textHeight = text.trim() ? measureTextBlockHeight(text, widthPx, style) : 0;
  return textHeight + images.measureInlineExtra(children, widthPx, textHeight > 0 ? style.lineHeightPx : 0);
}

function estimateParagraphContentHeight(children: ParsedNode[], widthPx: number, images: AnswerImageEstimator): number {
  return images.splitParagraph(children, widthPx).reduce((sum, segment) => sum + (
    segment.kind === 'image'
      ? segment.heightPx
      : estimateInlineHeight(segment.nodes, widthPx, READING_STYLE, images)
  ), 0);
}

function estimateHeadingHeight(node: HeadingNode, widthPx: number, images: AnswerImageEstimator): number {
  const fontSizePx = readingHeadingFontSizePx(node.level);
  const lineHeightPx = Math.round(fontSizePx * READING_HEADING_LINE_HEIGHT_RATIO);
  // 标题上 1.1em、下 0.4em（与相邻段落 0.5em 折叠，取较大者）。
  const marginPx = readingEm(1.1, fontSizePx) + Math.max(readingEm(0.4, fontSizePx), readingEm(0.5));
  return estimateInlineHeight(node.children, widthPx, { fontSizePx, lineHeightPx }, images) + marginPx;
}

function estimateListItemHeight(node: ListItemNode, widthPx: number, images: AnswerImageEstimator): number {
  const innerWidth = Math.max(widthPx - readingEm(1.4), MIN_CONTENT_WIDTH_PX);
  const [first] = node.children;
  // 与 li > .md-paragraph:only-child 同步，单段项只留项距，否则长列表每项都多估一份段距。
  const content = node.children.length === 1 && first.type === 'paragraph'
    ? estimateParagraphContentHeight(getNodeChildren(first), innerWidth, images)
    : estimateNodeCollectionHeight(node.children, innerWidth, images);
  return content + readingEm(0.2);
}

function estimateListHeight(node: ListNode, widthPx: number, images: AnswerImageEstimator): number {
  return node.items.reduce((sum, item) => sum + estimateListItemHeight(item, widthPx, images), 0) + readingEm(0.5);
}

function estimateCodeBlockHeight(node: CodeBlockNode, widthPx: number): number {
  const lines = node.code.split('\n').length;
  const innerWidth = Math.max(widthPx - 24, MIN_CONTENT_WIDTH_PX);
  const bodyHeight = measureTextBlockHeight(node.code, innerWidth, {
    fontSizePx: 13,
    lineHeightPx: 20,
  });
  return Math.max(lines * 20, bodyHeight) + 28;
}

function estimateTableHeight(node: TableNode, widthPx: number, images: AnswerImageEstimator): number {
  const columnCount = Math.max(node.header.cells.length, 1);
  const innerWidth = Math.max(widthPx - 16, MIN_CONTENT_WIDTH_PX);
  const columnWidth = Math.max(innerWidth / columnCount, 80);
  // 表格字号 0.9em，行高继承正文的 22px；单元格上下内边距各 6px 加 1px 边框。
  const tableCellStyle: TextStyleSpec = {
    fontSizePx: readingEm(0.9),
    lineHeightPx: READING_LINE_HEIGHT_PX,
  };
  const cellChromePx = 14;
  const headerHeight = node.header.cells.reduce((max, cell) => Math.max(
    max,
    estimateInlineHeight(cell.children, columnWidth, tableCellStyle, images),
  ), 0) + cellChromePx;
  const rowHeights = node.rows.map((row) => row.cells.reduce((max, cell) => Math.max(
    max,
    estimateInlineHeight(cell.children, columnWidth, tableCellStyle, images),
  ), 0) + cellChromePx);
  return headerHeight + rowHeights.reduce((sum, height) => sum + height, 0) + readingEm(1);
}

function estimateParagraphLikeHeight(text: string, widthPx: number, style: TextStyleSpec, gapPx: number): number {
  return measureTextBlockHeight(text, widthPx, style) + gapPx;
}

function estimateNodeHeight(node: ParsedNode, widthPx: number, images: AnswerImageEstimator): number {
  switch (node.type) {
    case 'heading':
      return estimateHeadingHeight(node as HeadingNode, widthPx, images);
    case 'paragraph':
      return estimateParagraphContentHeight(getNodeChildren(node), widthPx, images) + readingEm(0.5);
    case 'list':
      return estimateListHeight(node as ListNode, widthPx, images);
    case 'code_block':
      return estimateCodeBlockHeight(node as CodeBlockNode, widthPx);
    case 'table':
      return estimateTableHeight(node as TableNode, widthPx, images);
    case 'blockquote':
      return estimateNodeCollectionHeight(getNodeChildren(node), Math.max(widthPx - readingEm(1.4), MIN_CONTENT_WIDTH_PX), images) + readingEm(0.8);
    case 'math_block':
      return estimateParagraphLikeHeight(String((node as { content?: unknown }).content ?? ''), widthPx, {
        fontSizePx: 16,
        lineHeightPx: 26,
      }, 12);
    case 'thematic_break':
      return 18;
    case 'image':
      return estimateInlineHeight([node], widthPx, READING_STYLE, images);
    case 'html_block':
      return estimateParagraphLikeHeight(String((node as { content?: unknown }).content ?? ''), widthPx, READING_STYLE, readingEm(0.5));
    case 'definition_list':
      return (node as DefinitionListNode).items.reduce((sum: number, item: DefinitionItemNode) => (
        sum
        + estimateParagraphLikeHeight(extractInlineText(item.term), widthPx, READING_STYLE, readingEm(0.4))
        + estimateParagraphLikeHeight(extractInlineText(item.definition), Math.max(widthPx - 16, MIN_CONTENT_WIDTH_PX), READING_STYLE, readingEm(0.5))
      ), 0);
    default: {
      const children = getNodeChildren(node);
      if (children.length > 0) {
        return estimateNodeCollectionHeight(children, widthPx, images);
      }
      const rawContent = (node as { content?: unknown }).content;
      if (typeof rawContent === 'string') {
        return estimateParagraphLikeHeight(rawContent, widthPx, READING_STYLE, readingEm(0.5));
      }
      return 0;
    }
  }
}

function estimateNodeCollectionHeight(nodes: ParsedNode[], widthPx: number, images: AnswerImageEstimator): number {
  return nodes.reduce((sum, node) => sum + estimateNodeHeight(node, widthPx, images), 0);
}

function estimateMarkdownContent(content: string, widthPx: number, conversationId: string | undefined): ContentAnalysis {
  if (content.trim().length === 0) {
    return { height: 0, containsTable: false, imageFactsVersion: null };
  }
  // 估高对应写完后的显示：不能按流式规则把 `a<b` 之后的内容或文末半成品标记当作未写完而裁掉。
  // 解析出错时与渲染器一样按块退回原文估高；错误日志由渲染器记录，这里不重复记。
  const nodes = parseMarkdownWithBlockFallback(
    content,
    block => parseMarkdownToStructure(block, markdown, { final: true }),
    () => {},
  );
  const images = createAnswerImageEstimator(conversationId);
  return {
    height: estimateNodeCollectionHeight(nodes, widthPx, images),
    containsTable: nodes.some(node => node.type === 'table'),
    imageFactsVersion: images.hasReadFacts() ? readConversationFileImageFactsVersion() : null,
  };
}

function estimatePlainUserInputContent(content: string, widthPx: number): ContentAnalysis {
  if (content.trim().length === 0) {
    return { height: 0, containsTable: false, imageFactsVersion: null };
  }

  /**
   * 中文说明：
   * - UserMessage 当前用 `v-text + white-space: pre-wrap` 渲染，不走 Markdown；
   * - 因此用户输入估高也走纯文本测量，避免超长请求在每个流式 chunk 到来时被 Markdown parser 全量解析。
   * - 这里复用现有 TextMeasureService。浏览器环境优先走 pretext，Node/异常时自动回退启发式测量。
   */
  return {
    height: measureTextBlockHeight(content, widthPx, READING_STYLE),
    containsTable: false,
    imageFactsVersion: null,
  };
}

function estimateUserImageGalleryHeight(message: BaseMessage, widthPx: number): number {
  const imageCount = message.attachments?.length ?? 0;
  if (imageCount === 0) return 0;
  const galleryWidth = Math.min(widthPx, USER_IMAGE_GALLERY_MAX_WIDTH_PX);
  if (imageCount === 1) {
    return (galleryWidth * 10 / 16) + USER_IMAGE_GALLERY_BOTTOM_MARGIN_PX;
  }
  const columnWidth = (galleryWidth - USER_IMAGE_GALLERY_GAP_PX) / 2;
  const rowHeight = columnWidth * 3 / 4;
  const rowCount = Math.ceil(imageCount / 2);
  return (rowCount * rowHeight)
    + ((rowCount - 1) * USER_IMAGE_GALLERY_GAP_PX)
    + USER_IMAGE_GALLERY_BOTTOM_MARGIN_PX;
}

function contentEstimated(height: number, containsTable = false): ContentHeightParts {
  return { estimated: height, deterministic: 0, containsTable };
}

function contentDeterministic(height: number): ContentHeightParts {
  return { estimated: 0, deterministic: height, containsTable: false };
}

function readPositiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function readToolResultImageMedia(value: unknown): MeasuredImageMedia[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is MeasuredImageMedia => {
    if (!isRecord(item)) return false;
    return typeof item.path === 'string'
      && item.path.trim().length > 0
      && readPositiveNumber(item.width) !== undefined
      && readPositiveNumber(item.height) !== undefined;
  });
}

function readImageGenerationDataPaths(result: Record<string, unknown>): string[] {
  const data = result.data;
  if (typeof data === 'string' && data.trim().length > 0) {
    return [data.trim()];
  }
  if (!Array.isArray(data)) {
    return [];
  }
  return data
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function readSingleImageRatio(
  imagePath: string,
  media: readonly MeasuredImageMedia[],
): ImageGenerationSingleRatio | undefined {
  const matched = media.find((item) => item.path.trim() === imagePath);
  if (!matched) return undefined;
  return { width: matched.width, height: matched.height };
}

function estimateImageGenerationContentHeight(
  message: ToolCallMessage,
  contentWidthPx: number,
): ContentHeightParts | undefined {
  const metadata = message.metadata;
  if (metadata.tool_name !== 'generate_image' && metadata.tool_name !== 'text_to_image') {
    return undefined;
  }

  if (metadata.data === undefined) {
    return undefined;
  }
  const result = { data: metadata.data };

  const imagePaths = readImageGenerationDataPaths(result);
  if (imagePaths.length === 0) {
    return undefined;
  }

  const media = readToolResultImageMedia(metadata.presentation?.media);
  const singleImageRatio = imagePaths.length === 1
    ? readSingleImageRatio(imagePaths[0], media)
    : undefined;

  const height = calculateImageGenerationResultHeight(
    imagePaths.length,
    singleImageRatio,
    contentWidthPx,
  );
  return contentDeterministic(height);
}

function estimateMessageContentHeightParts(
  message: BaseMessage,
  widthPx: number,
  registry: EstimationRegistry,
  conversationId: string | undefined,
): ContentHeightParts {
  const textWidth = Math.max(widthPx - registry.message.horizontalPaddingPx, MIN_CONTENT_WIDTH_PX);
  switch (message.type) {
    case 'user_input': {
      const analysis = getCachedContentAnalysis(
        message,
        'plain-user-input',
        textWidth,
        (content) => estimatePlainUserInputContent(content, textWidth),
      );
      return contentEstimated(
        analysis.height + estimateUserImageGalleryHeight(message, textWidth),
        analysis.containsTable,
      );
    }
    case 'tool_calls':
      return estimateImageGenerationContentHeight(message, textWidth) ?? contentEstimated(88);
    default: {
      const analysis = getCachedContentAnalysis(
        message,
        'markdown',
        textWidth,
        (content) => estimateMarkdownContent(content, textWidth, conversationId),
      );
      return contentEstimated(analysis.height, analysis.containsTable);
    }
  }
}

export function estimateConversationMessageLayout(
  message: BaseMessage,
  registry: EstimationRegistry,
  widthPx?: number,
  /** 消息所属对话；同名图片在不同对话里是不同文件，已知尺寸按它区分。 */
  conversationId?: string,
): ConversationMessageLayoutEstimate {
  const components = estimateConversationMessageHeightComponents(message, registry, widthPx, conversationId);
  return {
    estimatedHeight: components.estimatedHeight + components.deterministicHeight,
    containsTable: components.containsTable,
  };
}

function estimateConversationMessageHeightComponents(
  message: BaseMessage,
  registry: EstimationRegistry,
  widthPx?: number,
  conversationId?: string,
): MessageHeightComponents {
  if (message.type === 'thought' && message.metadata.is_complete) {
    // 完成态 Thought 首次挂载必然折叠且正文不进入 DOM。这里必须与展示状态一致，
    // 否则离屏估高会为了不可见正文解析整段 Markdown，并制造远大于折叠壳的高度。
    return {
      estimatedHeight: registry.message.min,
      deterministicHeight: 0,
      containsTable: false,
    };
  }

  const resolvedWidth = normalizeWidth(widthPx);
  const content = estimateMessageContentHeightParts(message, resolvedWidth, registry, conversationId);
  return {
    estimatedHeight: clamp(
      registry.message.base
        + registry.message.verticalPaddingPx
        + content.estimated,
      registry.message.min,
      registry.message.max,
    ),
    deterministicHeight: content.deterministic,
    containsTable: content.containsTable,
  };
}

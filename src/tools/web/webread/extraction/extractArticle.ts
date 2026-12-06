import { Readability } from '@mozilla/readability';
import type { WebDocumentWarning, WebPageAccessBarrier } from '../../definitions/webDocument';
import { WebFailureError } from '../../shared/webFailure';
import { extractSemanticDom } from './extractSemanticDom';
import { normalizeExtractedText } from './normalizeExtractedText';
import { READABLE_MAIN_SELECTOR } from '../render-capture/definitions/renderCaptureContract';
import { extractDatedRegionList } from './extractDatedRegionList';
import { extractPortalHeadlines, extractPortalStoryFeed, isPortalHome } from './extractPortalHeadlines';
import { parseCanonicalHtmlDocument } from './parseCanonicalHtmlDocument';
import { isExplicitlyHidden, prepareReadableDocument } from './prepareReadableDocument';
import { renderReadableMarkdown } from './renderReadableMarkdown';
import { extractPageResources } from './extractPageResources';
import { extractPageImages } from './extractPageImages';
import type { WebPageImage } from '@app/schemas';
import { extractTabularDom, extractTabularContext } from './extractTabularDom';
import type { WebPageResource } from '../../definitions/webDocument';
import { WEB_READ_SUBSTANTIAL_CONTENT_CHARS } from '../definitions/readLadder';
import {
  evaluateDynamicExtractionWarnings,
  extractEmbeddedFrameResources,
  inspectDynamicShellSignals,
} from './detectDynamicPageSignals';
import { isRecord } from '@linnya/foundation';

export type ArticleExtractionWarning = WebDocumentWarning;

export interface ExtractArticleResult {
  extractor: 'readability' | 'semantic_dom' | 'tabular_dom';
  title: string;
  text: string;
  byline?: string;
  publishedAt?: string;
  siteName?: string;
  language?: string;
  excerpt?: string;
  qualityScore: number;
  warnings: ArticleExtractionWarning[];
  textToHtmlRatio: number;
  rawHtmlLength: number;
  accessBarrier?: WebPageAccessBarrier;
  diagnostics: ArticleExtractionDiagnostics;
  resources: WebPageResource[];
  /** 正文主要图片候选与页面版权声明，从清理前的原始 DOM 读取。 */
  images: WebPageImage[];
  pageRights?: string;
}

export interface ArticleExtractionDiagnostics {
  /** 当前 baseline 的两个候选结果长度；不代表内容正确性。 */
  readonly readabilityTextLength: number;
  readonly semanticTextLength: number;
  readonly selected: ExtractArticleResult['extractor'];
  readonly semanticCandidateCount: number;
  readonly readabilitySucceeded: boolean;
}

export interface ArticleExtractor {
  /** 稳定的内部身份，不能成为模型可见的可信度分数。 */
  readonly name: string;
  extract(html: string, options?: ExtractArticleOptions): ExtractArticleResult;
}

interface StructuredMetadata {
  title?: string;
  byline?: string;
  publishedAt?: string;
  siteName?: string;
  /** 仅记录 JSON-LD articleBody 的归一化字符长度作升级信号，绝不保存或输出其文本内容。 */
  articleBodyLength?: number;
}

interface PageMetadataSnapshot {
  title?: string;
  byline?: string;
  publishedAt?: string;
  siteName?: string;
  language?: string;
  excerpt?: string;
}

type ReadabilityResult = ReturnType<Readability['parse']>;

export interface ExtractArticleOptions {
  /** 最终页面 URL，用于还原正文中的相对来源地址。 */
  readonly url?: string;
  /** 测试可替换第三方抽取器；生产默认仍只调用 Mozilla Readability 一次。 */
  readonly parseReadability?: (document: Document) => ReadabilityResult;
}

function readString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function readNamedValue(value: unknown): string | undefined {
  const direct = readString(value);
  if (direct) return direct;
  if (Array.isArray(value)) {
    for (const item of value) {
      const name = readNamedValue(item);
      if (name) return name;
    }
    return undefined;
  }
  return isRecord(value) ? readString(value['name']) : undefined;
}

function collectJsonLdRecords(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(collectJsonLdRecords);
  if (!isRecord(value)) return [];
  const graph = value['@graph'];
  return [value, ...(Array.isArray(graph) ? graph.flatMap(collectJsonLdRecords) : [])];
}

function readJsonLdMetadata(document: Document): StructuredMetadata {
  const records: Record<string, unknown>[] = [];
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    const source = script.textContent?.trim();
    if (!source) continue;
    try {
      const parsed: unknown = JSON.parse(source);
      records.push(...collectJsonLdRecords(parsed));
    } catch {
      // JSON-LD 是可选元数据；页面中的单个坏脚本不能阻断正文抽取。
    }
  }

  let metadata: Omit<StructuredMetadata, 'articleBodyLength'> = {};
  let maxArticleBodyLength = 0;
  for (const record of records) {
    const articleBody = readString(record['articleBody']);
    if (articleBody) {
      maxArticleBodyLength = Math.max(maxArticleBodyLength, normalizeExtractedText(articleBody).length);
    }
    if (metadata.title || metadata.publishedAt || metadata.byline || metadata.siteName) continue;
    const title = readString(record['headline']) ?? readString(record['name']);
    const publishedAt = readString(record['datePublished']);
    const byline = readNamedValue(record['author']);
    const siteName = readNamedValue(record['publisher']);
    if (title || publishedAt || byline || siteName) {
      metadata = {
        ...(title ? { title } : {}),
        ...(publishedAt ? { publishedAt } : {}),
        ...(byline ? { byline } : {}),
        ...(siteName ? { siteName } : {}),
      };
    }
  }
  return {
    ...metadata,
    ...(maxArticleBodyLength > 0 ? { articleBodyLength: maxArticleBodyLength } : {}),
  };
}

function readMeta(document: Document, selectors: string[]): string | undefined {
  for (const selector of selectors) {
    const content = document.querySelector<HTMLMetaElement>(selector)?.content.trim();
    if (content) return content;
  }
  return undefined;
}

function readPageMetadata(document: Document): PageMetadataSnapshot {
  const title = readMeta(document, ['meta[property="og:title"]', 'meta[name="twitter:title"]'])
    || normalizeExtractedText(document.title)
    // 部分官方文档省略显式 <head>；linkedom 此时不填 document.title，
    // 但原始 title 元素仍存在，必须在 Readability 清理 DOM 前读取。
    || normalizeExtractedText(document.querySelector('title')?.textContent);
  const byline = readMeta(document, ['meta[name="author"]', 'meta[property="article:author"]']);
  const publishedAt = readMeta(document, [
    'meta[property="article:published_time"]',
    'meta[name="date"]',
  ]);
  const siteName = readMeta(document, ['meta[property="og:site_name"]']);
  const language = normalizeExtractedText(document.documentElement.lang)
    || readMeta(document, ['meta[http-equiv="content-language"]']);
  const excerpt = readMeta(document, ['meta[name="description"]', 'meta[property="og:description"]']);
  return {
    ...(title ? { title } : {}),
    ...(byline ? { byline } : {}),
    ...(publishedAt ? { publishedAt } : {}),
    ...(siteName ? { siteName } : {}),
    ...(language ? { language } : {}),
    ...(excerpt ? { excerpt } : {}),
  };
}

function elementTextLength(elements: NodeListOf<Element>): number {
  let length = 0;
  for (const element of elements) length += normalizeExtractedText(element.textContent).length;
  return length;
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(1, Math.round(value * 100) / 100));
}

function detectAccessBarrier(document: Document, bodyTextLength: number): WebPageAccessBarrier | undefined {
  // 常规页面经常嵌入不可见验证或登录组件；只在正文稀疏时把明确 DOM 标记视为访问屏障。
  if (bodyTextLength >= 500) return undefined;
  const captchaMarkers = document.querySelectorAll(
    '[id*="captcha"], [class*="captcha"], iframe[src*="recaptcha"], iframe[src*="hcaptcha"], [data-sitekey]',
  );
  for (const marker of captchaMarkers) if (!isExplicitlyHidden(marker)) return 'captcha';
  for (const input of document.querySelectorAll('input[type="password"]')) {
    if (!isExplicitlyHidden(input)) return 'login_required';
  }
  return undefined;
}

function extractArticleBaseline(
  html: string,
  options: ExtractArticleOptions = {},
): ExtractArticleResult {
  // parse5 只负责按浏览器语义规范化 tag soup；随后仍使用轻量 linkedom DOM，
  // 不执行页面脚本，也不引入 jsdom 的网络/XHR 运行时。
  const document = parseCanonicalHtmlDocument(html);
  const jsonLd = readJsonLdMetadata(document);
  const pageMetadata = readPageMetadata(document);
  const bodyTextLength = normalizeExtractedText(document.body?.textContent).length;
  const tableTextLength = elementTextLength(document.querySelectorAll('table'));
  const listTextLength = elementTextLength(document.querySelectorAll('ul, ol'));
  const tableRowCount = document.querySelectorAll('table tr').length;
  const listItemCount = document.querySelectorAll('li').length;
  const scriptCount = document.querySelectorAll('script').length;
  const accessBarrier = detectAccessBarrier(document, bodyTextLength);
  const resourcesByUrl = new Map(
    extractPageResources(document, options.url, { anchors: false })
      .map(resource => [resource.url, resource] as const),
  );
  const embeddedFrames = extractEmbeddedFrameResources(document, options.url);
  const dynamicShellSignals = inspectDynamicShellSignals(document);
  // 懒加载属性、figure 图注和页脚版权声明在正文清理时会被删改，先从原始 DOM 读取。
  const pageImages = extractPageImages(document, options.url);
  // Readability.parse() 会原地清理 DOM；语义备选必须先读取原始主区域，
  // 否则它只能看到 Readability 已经删减过的节点，无法补回遗漏正文。
  const { hiddenMainTextLength, hasPendingCodeExample } = prepareReadableDocument(document, options.url);
  for (const resource of [
    ...extractPageResources(document, options.url, { metadata: false }),
    ...embeddedFrames.sameOriginResources,
    ...embeddedFrames.sameSiteCrossOriginResources,
  ]) {
    if (!resourcesByUrl.has(resource.url)) resourcesByUrl.set(resource.url, resource);
  }
  const mainRegions = document.querySelectorAll(READABLE_MAIN_SELECTOR);
  const tabular = mainRegions.length === 0 ? extractTabularDom(document) : undefined;
  const datedList = mainRegions.length === 0 && !tabular?.tableCount ? extractDatedRegionList(document) : undefined;
  const home = isPortalHome(options.url);
  const listCandidate = datedList ?? (mainRegions.length === 0 && !tabular?.tableCount && home
    ? extractPortalHeadlines(document) : undefined);
  let semantic = extractSemanticDom(listCandidate ? [listCandidate] : mainRegions);
  let semanticCandidateCount = listCandidate ? 1 : mainRegions.length;
  if (home && !listCandidate && !tabular?.tableCount && semantic.textLength < 200) {
    const feed = extractPortalStoryFeed(document);
    if (feed) {
      const stories = extractSemanticDom([feed]);
      if (stories.textLength > semantic.textLength) semantic = stories;
      semanticCandidateCount++;
    }
  }
  let article: ReadabilityResult;
  try {
    article = options.parseReadability
      ? options.parseReadability(document)
      : new Readability(document, {
          charThreshold: 100,
          disableJSONLD: true,
        }).parse();
  } catch (cause: unknown) {
    // 已有明确语义主区域时，Readability 只是可替换的增强抽取器；它失败不能
    // 推翻已经取得的正文。没有任何正文时才把第三方异常提升为领域失败。
    if (!semantic.text && !tabular?.text) {
      throw new WebFailureError(
        'extraction_error',
        '[WEB_READ_EXTRACTION_FAILED] 网页正文抽取器执行失败（stage=readability）。',
        {
          details: { extractionStage: 'readability' },
          cause,
        },
      );
    }
    article = null;
  }
  // 使用 Readability 选中的 HTML，不能读取 textContent 丢失段落/单元格边界。
  const readableBody = article?.content ? parseCanonicalHtmlDocument(article.content).body : undefined;
  const readabilityText = readableBody ? renderReadableMarkdown(readableBody) : '';
  const readabilityLength = normalizeExtractedText(readableBody?.textContent).length;
  // 链接地址和保留的表格标记不是正文文字，不能让它们抬高质量信号或改变主区域选择。
  const useSemanticDom = semantic.textLength > readabilityLength
    && (readabilityLength < 200
      || (!listCandidate && semantic.textLength - readabilityLength >= 300
        && semantic.textLength >= readabilityLength * 1.35));
  const primaryText = useSemanticDom ? semantic.text : readabilityText;
  const primaryLength = useSemanticDom ? semantic.textLength : readabilityLength;
  // 只在文章抽取不足且真实数据表被遗漏时选择表格视图；不能仅凭原始 HTML
  // 的表格行数放宽质量检查。说明/脚注保留在已选正文中，不从全页猜取。
  const useTabularDom = tabular !== undefined && tabular.tableCount > 0
    && primaryLength < WEB_READ_SUBSTANTIAL_CONTENT_CHARS;
  const context = useTabularDom ? extractTabularContext(readableBody, tabular) : undefined;
  const extractor = useTabularDom ? 'tabular_dom' : useSemanticDom ? 'semantic_dom' : 'readability';
  const text = useTabularDom ? [tabular.text, context?.text].filter(Boolean).join('\n\n') : primaryText;
  const textLength = useTabularDom ? tabular.textLength + (context?.textLength ?? 0) : primaryLength;
  const textToHtmlRatio = textLength / Math.max(1, html.length);
  const warnings = new Set<ArticleExtractionWarning>();

  if (hasPendingCodeExample) warnings.add('embedded_code_pending');
  if (!article) warnings.add('readability_failed');
  if (!textLength) warnings.add('empty_content');
  if (!textLength && resourcesByUrl.size > 0) warnings.add('metadata_only');
  else if (textLength < 200) warnings.add('content_too_short');
  if (html.length >= 1_000 && textToHtmlRatio < 0.02) warnings.add('low_text_ratio');
  if (textLength < 200 && bodyTextLength < 300 && scriptCount >= 3) warnings.add('js_shell');
  if (tableRowCount >= 3 && tableTextLength / Math.max(1, bodyTextLength) >= 0.5) {
    warnings.add('table_dominant');
  }
  if (listItemCount >= 5 && listTextLength / Math.max(1, bodyTextLength) >= 0.6) {
    warnings.add('list_dominant');
  }
  const dynamicWarnings = evaluateDynamicExtractionWarnings({
    textLength,
    scriptCount,
    sameOriginFrameCount: embeddedFrames.sameOriginResources.length,
    hiddenMainTextLength,
    jsonLdArticleBodyLength: jsonLd.articleBodyLength ?? 0,
    hasEmptyMountRoot: dynamicShellSignals.hasEmptyMountRoot,
    hasBusyMainRegion: dynamicShellSignals.hasBusyMainRegion,
  });
  if (embeddedFrames.hasInlineDocument) warnings.add('embedded_same_origin_iframe');
  for (const warning of dynamicWarnings) warnings.add(warning);

  let qualityScore = 1;
  if (warnings.has('readability_failed')) qualityScore -= 0.3;
  if (warnings.has('empty_content')) qualityScore = 0;
  if (warnings.has('content_too_short')) qualityScore -= 0.35;
  if (warnings.has('low_text_ratio')) qualityScore -= 0.25;
  if (warnings.has('js_shell')) qualityScore -= 0.4;
  if (warnings.has('table_dominant')) qualityScore -= 0.15;
  if (warnings.has('list_dominant')) qualityScore -= 0.15;
  if (dynamicWarnings.length > 0) qualityScore -= 0.3;

  const title = (useSemanticDom ? semantic.title : normalizeExtractedText(article?.title))
    || jsonLd.title
    || pageMetadata.title
    || semantic.title
    || '';
  const byline = normalizeExtractedText(article?.byline)
    || jsonLd.byline
    || pageMetadata.byline;
  const publishedAt = normalizeExtractedText(article?.publishedTime)
    || jsonLd.publishedAt
    || pageMetadata.publishedAt;
  const siteName = normalizeExtractedText(article?.siteName)
    || jsonLd.siteName
    || pageMetadata.siteName;
  const language = normalizeExtractedText(article?.lang)
    || pageMetadata.language;
  const excerpt = normalizeExtractedText(article?.excerpt)
    || pageMetadata.excerpt;

  return {
    extractor,
    title,
    text,
    qualityScore: clampScore(qualityScore),
    warnings: [...warnings],
    textToHtmlRatio,
    rawHtmlLength: html.length,
    diagnostics: {
      readabilityTextLength: readabilityLength,
      semanticTextLength: semantic.textLength,
      selected: extractor,
      semanticCandidateCount,
      readabilitySucceeded: article !== null,
    },
    resources: [...resourcesByUrl.values()].slice(0, 16),
    images: pageImages.images,
    ...(pageImages.pageRights ? { pageRights: pageImages.pageRights } : {}),
    ...(accessBarrier ? { accessBarrier } : {}),
    ...(byline ? { byline } : {}),
    ...(publishedAt ? { publishedAt } : {}),
    ...(siteName ? { siteName } : {}),
    ...(language ? { language } : {}),
    ...(excerpt ? { excerpt } : {}),
  };
}

/** 当前生产 baseline；未来候选抽取器必须实现同一内部合同后再进入差分测试。 */
export const currentArticleExtractor: ArticleExtractor = {
  name: 'linnya_readability_semantic',
  extract: extractArticleBaseline,
};

export function extractArticle(
  html: string,
  options: ExtractArticleOptions = {},
): ExtractArticleResult {
  return currentArticleExtractor.extract(html, options);
}

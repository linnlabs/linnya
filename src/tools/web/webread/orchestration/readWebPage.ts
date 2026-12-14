import { Logger } from '@shared/logger';
import {
  WEB_READ_DEFAULT_RETURN_CHARS,
  WEB_READ_MAX_CAPTURE_CHARS,
  WEB_READ_MAX_CONTENT_CHARS,
  WebReadResultSchema,
  type WebReadCitation,
} from '@app/schemas';
import { resolveToolResultImageDelivery, type ToolContext } from '../../../types';
import {
  requireToolConversationScope,
  resolveToolConversationId,
} from 'src/app-hosts/linnya/adapters/tools/conversation-scope';
import { assertAllowedWebUrl } from '../../shared/urlPolicy';
import { normalizeUrl } from '../../websearch/citations/normalizeUrl';
import type { WebReadLadderResult } from '../definitions/readLadder';
import type { WebReadConfig } from '../definitions/webReadConfig';
import type { WebReadProvider } from '../providers/types';
import { getWebReadConfig } from '../ports/webReadConfigReader';
import {
  WebFailureError,
  getWebAccessBlockKind,
  getWebFailureDiagnostics,
  getWebFailureKind,
  formatWebFailureDiagnostics,
} from '../../shared/webFailure';
import type { WebEvidenceWriter } from '../../shared/ports/webEvidenceWriter';
import { requireWebEvidenceWriter } from '../../shared/orchestration/webEvidenceWriterContext';
import type { WebCacheRuntime } from '../../shared/cache/webCacheFactory';
import { createWebCacheRuntime, getWebCacheRuntime } from '../../shared/cache/webCacheFactory';
import { MemoryWebCache } from '../../shared/cache/adapters/memoryWebCache';
import { readWebPageWithCache } from './readWithCache';
import { saveEvidenceWithInFlight } from '../../shared/cache/orchestration/saveEvidenceWithInFlight';
import type { WebCacheStatus } from '../../shared/cache/definitions/webCache';
import {
  requireCitationRefAllocator,
  requireCitationSequenceOffset,
} from '../../../../domains/citation';
import { buildWebReadObservation } from '../functions/buildWebReadObservation';
import { describeWebFile } from '../file-acquisition/functions/describeWebFile';
import type { WebFileStore } from '../file-acquisition/definitions/webFileAcquisition';
import { buildWebReadBlockFeedback } from '../functions/buildWebReadBlockFeedback';
import { buildWebReadFailureFeedback } from '../functions/buildWebReadFailureFeedback';
import { formatWebReadPartialContent, formatWebReadRecoveryResources } from '../functions/webReadRecoveryResources';
import {
  findInWebText,
  sliceWebTextWindow,
  WebReadWindowError,
  type WebTextFindResult,
  type WebTextWindow,
} from '../functions/webReadWindow';
import { readWebPdfText, type WebPdfTextResult } from './readWebPdfText';
import { isRecord } from '@linnya/foundation';
import { getImageSourceRegistry, type ImageSourceRegistry, type ImageSourceRecord } from '../../shared/images/imageSourceRegistry';
import type { WebImageSource } from '@app/schemas';

const logger = new Logger('ReadWebPage');

/** 媒体类型按解码确认过的格式给，不用响应头（可能是 application/octet-stream）。 */
const IMAGE_MEDIA_TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;

export const MAX_WEB_PAGE_CONTENT_CHARS = WEB_READ_MAX_CONTENT_CHARS;
export const DEFAULT_WEB_PAGE_RETURN_CHARS = WEB_READ_DEFAULT_RETURN_CHARS;
const SNIPPET_CHARS = 300;

export interface ReadWebPageParams {
  url: string;
  maxChars?: number;
  titleHint?: string;
  /** 已保存正文的起始字符偏移（UTF-16）。 */
  offset?: number;
  /** 在已保存正文或 PDF 页文字里查找。 */
  find?: string;
  /** 仅 PDF：页范围。 */
  pages?: string;
}

export interface ReadWebPageDependencies {
  provider?: WebReadProvider;
  renderProvider?: WebReadProvider | null;
  managedProvider?: WebReadProvider | null;
  config?: WebReadConfig;
  evidenceWriter?: WebEvidenceWriter;
  cacheRuntime?: WebCacheRuntime;
  fileStore?: WebFileStore;
  imageSources?: ImageSourceRegistry;
}

function toWebImageSource(record: ImageSourceRecord): WebImageSource {
  return {
    found_via: record.foundVia,
    page_url: record.pageUrl,
    ...(record.provider ? { provider: record.provider } : {}),
    ...(record.title ? { title: record.title } : {}),
    ...(record.creator ? { creator: record.creator } : {}),
    ...(record.license ? { license: record.license } : {}),
    ...(record.attribution ? { attribution: record.attribution } : {}),
    ...(record.caption ? { caption: record.caption } : {}),
    ...(record.credit ? { credit: record.credit } : {}),
    ...(record.pageRights ? { page_rights: record.pageRights } : {}),
  };
}

function createAbortError(): Error {
  const error = new Error('The user aborted a request.');
  error.name = 'AbortError';
  return error;
}

function resolveMaxChars(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
    return DEFAULT_WEB_PAGE_RETURN_CHARS;
  return Math.min(Math.floor(value), MAX_WEB_PAGE_CONTENT_CHARS);
}

function tryParseProviderErrorPayload(content: string): { errCode?: number } | null {
  const trimmed = content.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!isRecord(parsed)) return null;
    const record = parsed;
    const errCode = typeof record['errCode'] === 'number' ? record['errCode'] : undefined;
    const errMsg = typeof record['errMsg'] === 'string' ? record['errMsg'].trim() : undefined;
    if (errCode === undefined && !errMsg) return null;
    // 只保留数值状态；errMsg 仅参与错误形态识别，不能成为可信异常正文。
    return { ...(errCode !== undefined ? { errCode } : {}) };
  } catch {
    return null;
  }
}

export async function runReadWebPage(
  params: ReadWebPageParams,
  context: ToolContext,
  dependencies: ReadWebPageDependencies = {}
): Promise<string> {
  const startedAt = Date.now();
  if (context.abortSignal?.aborted) {
    logger.error('[runReadWebPage] 读取已取消', {
      operation: 'read',
      outcome: 'cancelled',
      failureKind: 'aborted',
      tookMs: 0,
    });
    throw createAbortError();
  }

  let allowedUrl: URL;
  try {
    allowedUrl = assertAllowedWebUrl(params.url);
  } catch (error: unknown) {
    logger.error('[runReadWebPage] URL 策略拒绝', {
      operation: 'read',
      outcome: 'policy_denied',
      failureKind: getWebFailureKind(error),
      tookMs: Date.now() - startedAt,
    });
    throw error;
  }

  const maxChars = resolveMaxChars(params.maxChars);
  const citationOffset = requireCitationSequenceOffset(context);
  const initialProvider = dependencies.provider?.name ?? 'local_http';
  // 一次读取只捕获一次配置，缓存身份与实际 Provider 选路共享该快照。
  const config = dependencies.config ?? getWebReadConfig();
  const renderProvider =
    dependencies.renderProvider !== undefined
      ? dependencies.renderProvider
      : config.renderEnabled
        ? undefined
        : null;
  const managedProvider =
    dependencies.managedProvider !== undefined
      ? dependencies.managedProvider
      : config.managedReader === 'none'
        ? null
        : undefined;

  logger.info('[runReadWebPage] 开始读取', {
    operation: 'read',
    provider: initialProvider,
    routeStrategy: 'local_http_render_managed',
    renderEnabled: config.renderEnabled,
    managedReader: config.managedReader,
    route: allowedUrl.origin,
    maxChars,
  });
  let ladderResult: WebReadLadderResult;
  let cacheStatus: WebCacheStatus;
  const cacheRuntime =
    dependencies.cacheRuntime ??
    (dependencies.provider ? createWebCacheRuntime(new MemoryWebCache()) : getWebCacheRuntime());
  try {
    const cachedRead = await readWebPageWithCache(
      {
        url: allowedUrl.toString(),
        // 缓存统一保存快照上限内的全文，调用级窗口只在下方截取。
        // 否则先读 1k 会污染同 URL 缓存，后续续读永远拿不到全文。
        maxChars: WEB_READ_MAX_CAPTURE_CHARS,
        signal: context.abortSignal,
        acceptStaleSnapshot: params.offset !== undefined || params.find !== undefined,
      },
      {
        ...(dependencies.provider ? { provider: dependencies.provider } : {}),
        ...(renderProvider !== undefined ? { renderProvider } : {}),
        ...(managedProvider !== undefined ? { managedProvider } : {}),
        config,
        runtime: cacheRuntime,
      }
    );
    ladderResult = cachedRead.ladderResult;
    cacheStatus = cachedRead.cacheStatus;
  } catch (error: unknown) {
    logger.error('[runReadWebPage] Provider 读取失败', {
      operation: 'read',
      provider: initialProvider,
      route: allowedUrl.origin,
      outcome: context.abortSignal?.aborted ? 'cancelled' : 'error',
      failureKind: getWebFailureKind(error),
      ...getWebFailureDiagnostics(error),
      tookMs: Date.now() - startedAt,
    });
    const diagnostic = formatWebFailureDiagnostics(error);
    const urlWasObserved = getWebFailureKind(error) === 'http_404' && !context.abortSignal?.aborted
      ? context.webReadAccessHistory?.hasObservedUrl?.({
          url: allowedUrl.toString(), currentRunId: context.runId,
          currentToolCallId: context.parentToolCallId,
        }) : undefined;
    const recovery = !context.abortSignal?.aborted
      ? buildWebReadFailureFeedback(error, { hostname: allowedUrl.hostname, urlWasObserved }) : '';
    const resources = !context.abortSignal?.aborted ? formatWebReadRecoveryResources(error) : '';
    const partialContent = !context.abortSignal?.aborted ? formatWebReadPartialContent(error) : '';
    let feedback = '';
    if (
      !context.abortSignal?.aborted &&
      getWebAccessBlockKind(error) &&
      context.webReadAccessHistory
    ) {
      const history = context.webReadAccessHistory.read({
        hostname: allowedUrl.hostname,
        currentRunId: context.runId,
        currentToolCallId: context.parentToolCallId,
      });
      feedback = buildWebReadBlockFeedback(allowedUrl.hostname, history);
    }
    if (error instanceof Error && (diagnostic || feedback || recovery || partialContent || resources)) {
      // in-flight 错误可被不同会话共享，模型诊断与会话反馈只在调用侧生成，不修改共享对象。
      throw new WebFailureError(
        error instanceof WebFailureError ? error.kind : getWebFailureKind(error),
        [error.message, diagnostic, recovery, feedback, partialContent, resources].filter(Boolean).join('\n'),
        {
          status:
            error instanceof WebFailureError
              ? error.status
              : getWebFailureDiagnostics(error).status,
          ...(error instanceof WebFailureError ? { details: error.details } : {}),
          cause: error,
        }
      );
    }
    throw error;
  }
  const readResult = ladderResult.readResult;
  const fileStore = dependencies.fileStore ?? context.webFileStore;
  if (readResult.filePayload && !fileStore) {
    throw new Error('Web file acquisition requires a host-admitted conversation file store.');
  }
  const saved =
    readResult.filePayload && fileStore
      ? await fileStore.save({
          ...readResult.filePayload,
          requestedUrl: params.url,
          finalUrl: readResult.finalUrl,
          mimeType: readResult.contentType.split(';')[0].trim().toLowerCase(),
          acquiredAt: readResult.fetchedAt,
          signal: context.abortSignal,
        })
      : undefined;
  const file = saved?.receipt;
  context.abortSignal?.throwIfAborted();
  // 准入和 Chromium 会编码中文。只有本次请求与实际取得的页面相同，才保留输入的查询写法。
  // 缓存命中时两者还可能仅相差追踪参数，跳转到其他页面仍以实际最终地址为准。
  const finalCanonicalUrl = normalizeUrl(readResult.finalUrl);
  const canonicalUrl = finalCanonicalUrl === normalizeUrl(allowedUrl.href) ? normalizeUrl(params.url) : finalCanonicalUrl;
  const imageSources = dependencies.imageSources ?? getImageSourceRegistry();
  // 来源记录按对话划分；缺少对话身份时不记也不查（下方取引用编号时会按缺少 conversationId 报错）。
  const imageScope = resolveToolConversationId(context);
  // 网页上的图片候选：记下出现在哪一页、图注与署名，之后同一对话下载同一地址时写进回执。
  // 正文里的图片链接（Markdown 图片）也记下出现在哪一页：页面主图列表只收有尺寸依据的大图，
  // 模型可能从正文里拿到别的图片地址去下载。列表里的图后写入，带上图注与署名。
  // 正文链接的文字谁都能写，可信度最低，不顶替已有的图片检索或图片标记记录。
  if (imageScope) {
    const title = readResult.title.trim() ? { title: readResult.title.trim().slice(0, 300) } : {};
    const pageRights = readResult.pageRights ? { pageRights: readResult.pageRights } : {};
    if (!readResult.filePayload) {
      for (const match of readResult.content.matchAll(/!\[([^\]\n]{0,300})\]\((https?:\/\/[^\s)]+)/gu)) {
        const caption = match[1]?.trim();
        imageSources.remember(imageScope, match[2]!, {
          foundVia: 'web_page',
          pageEvidence: 'text_link',
          pageUrl: canonicalUrl,
          ...title,
          ...(caption ? { caption: caption.slice(0, 500) } : {}),
          ...pageRights,
        });
      }
    }
    for (const pageImage of readResult.images ?? []) {
      const caption = pageImage.caption ?? pageImage.alt;
      imageSources.remember(imageScope, pageImage.url, {
        foundVia: 'web_page',
        pageEvidence: 'page_image',
        pageUrl: canonicalUrl,
        ...title,
        ...(caption ? { caption: caption.slice(0, 500) } : {}),
        ...(pageImage.credit ? { credit: pageImage.credit } : {}),
        ...pageRights,
      });
    }
  }
  const imageRecord = imageScope && readResult.filePayload?.image
    ? imageSources.lookup(imageScope, params.url, readResult.finalUrl)
    : undefined;
  const image = readResult.filePayload?.image
    ? {
        width: readResult.filePayload.image.width,
        height: readResult.filePayload.image.height,
        ...(imageRecord ? { source: toWebImageSource(imageRecord) } : {}),
      }
    : undefined;

  const providerError = tryParseProviderErrorPayload(readResult.content);
  if (providerError) {
    const errCodeText =
      providerError.errCode !== undefined ? `（errCode=${providerError.errCode}）` : '';
    const error = new WebFailureError(
      'invalid_response',
      `读取网页失败：目标站点或网页读取服务返回错误${errCodeText}。`
    );
    logger.error('[runReadWebPage] Provider 返回错误正文', {
      operation: 'read',
      provider: ladderResult.selectedProvider,
      route: allowedUrl.origin,
      outcome: 'error',
      failureKind: 'invalid_response',
      tookMs: Date.now() - startedAt,
    });
    throw error;
  }

  const captureTruncated = readResult.truncated;
  let window: WebTextWindow | undefined;
  let textFind: WebTextFindResult | undefined;
  let pdfText: WebPdfTextResult | undefined;
  let pdfUnreadableReason: string | undefined;
  if (file?.format === 'pdf' && readResult.filePayload) {
    if (params.offset !== undefined) {
      throw new WebReadWindowError(
        '[WEB_READ_PDF_USES_PAGES] This URL is a PDF; read it with pages (e.g. "15-18") or find, not offset.',
      );
    }
    const outcome = await readWebPdfText({
      file,
      bytes: readResult.filePayload.bytes,
      ...(params.pages ? { pages: params.pages } : {}),
      ...(params.find !== undefined ? { find: params.find } : {}),
      ...(context.abortSignal ? { signal: context.abortSignal } : {}),
    });
    if (outcome.status === 'read') pdfText = outcome.result;
    else pdfUnreadableReason = outcome.reason;
  } else if (params.pages !== undefined) {
    throw new WebReadWindowError(
      '[WEB_READ_PAGES_NOT_PDF] pages applies only to PDF URLs; this response is not a PDF. Use offset or find.',
    );
  } else if (!file || file.format === 'csv') {
    if (params.find !== undefined) textFind = findInWebText(readResult.content, params.find);
    else window = sliceWebTextWindow(readResult.content, params.offset ?? 0, maxChars);
  }
  const content = pdfText
    ? pdfText.content
    : textFind
      ? textFind.matches.map(match => `[offset ${match.offset}] ${match.context}`).join('\n')
      : window?.content ?? '';
  const truncated = captureTruncated || window?.nextOffset !== undefined || pdfText?.nextPages !== undefined;
  const snapshotRefetched = (params.offset !== undefined || params.find !== undefined)
    && (cacheStatus === 'miss' || cacheStatus === 'revalidated');
  requireToolConversationScope({ context, errorPrefix: '[read_web_page]' });

  // 标题回填属于证据索引职责，不应在读取热路径扫描会话全部 bundle。
  // 当前由调用方显式传递搜索标题；未来如需自动回填，应接入 Evidence URL 索引 port。
  const resolvedTitle = readResult.title.trim() || params.titleHint?.trim() || canonicalUrl;
  const [ref] = await requireCitationRefAllocator(context).allocate([
    {
      sourceType: 'web',
      url: canonicalUrl,
    },
  ]);
  if (!ref) throw new Error('Web read citation allocator returned an incomplete batch.');
  const snippet = file ? describeWebFile(file) : content.slice(0, SNIPPET_CHARS);
  const siteName = readResult.siteName?.trim();
  const publishedAt = readResult.publishedAt?.trim();
  const author = readResult.byline?.trim();
  const citation: WebReadCitation = {
    sourceType: 'web',
    ref,
    index: citationOffset + 1,
    url: canonicalUrl,
    docTitle: resolvedTitle,
    snippet,
    ...(siteName ? { siteName } : {}),
    ...(publishedAt ? { publishedAt } : {}),
    ...(author ? { author } : {}),
  };

  const citations = {
    query: params.url,
    searchMode: 'web' as const,
    citations: [citation] as const,
  };
  let bundleId: string;
  try {
    ({ bundleId } = await saveEvidenceWithInFlight({
      runtime: cacheRuntime,
      writer: dependencies.evidenceWriter ?? requireWebEvidenceWriter(context),
      context,
      query: params.url,
      items: [
        {
          ref,
          title: resolvedTitle,
          snippet,
          contentText: file
            ? `${snippet}\nRequested URL: ${file.requestedUrl}\nFinal URL: ${file.finalUrl}${content ? `\nCaptured text:\n${content}` : ''}`
            : content,
          capturedAtMs: Date.now(),
          url: canonicalUrl,
          canonicalUrl,
          ...(readResult.siteName ? { siteName: readResult.siteName } : {}),
          ...(readResult.publishedAt ? { publishedAt: readResult.publishedAt } : {}),
          captureKind: file ? 'web_file' : 'web_page',
        },
      ],
    }));
  } catch (error: unknown) {
    logger.error('[runReadWebPage] Evidence 写入失败', {
      operation: 'read',
      provider: ladderResult.selectedProvider,
      route: allowedUrl.origin,
      outcome: 'error',
      failureKind: 'evidence_error',
      tookMs: Date.now() - startedAt,
      charCount: content.length,
    });
    throw error;
  }

  const observation = buildWebReadObservation({
    ref,
    title: resolvedTitle,
    url: canonicalUrl,
    siteName: readResult.siteName,
    content,
    contentHash: file?.sha256 ?? readResult.contentHash,
    capturedCharCount: readResult.content.length,
    captureTruncated,
    warnings: readResult.warnings,
    resources: readResult.resources,
    ...(readResult.images?.length ? { pageImages: readResult.images } : {}),
    ...(readResult.pageRights ? { pageRights: readResult.pageRights } : {}),
    file,
    ...(image ? { image } : {}),
    ...(window ? { window } : {}),
    ...(textFind && params.find !== undefined ? { find: { query: params.find, result: textFind } } : {}),
    ...(pdfText ? { pdf: pdfText, imageDelivery: resolveToolResultImageDelivery(context) } : {}),
    ...(pdfUnreadableReason ? { pdfUnreadableReason } : {}),
    snapshotRefetched,
  });

  logger.info('[runReadWebPage] 读取完成', {
    operation: 'read',
    provider: ladderResult.selectedProvider,
    initialProvider: ladderResult.initialProvider,
    renderMode: readResult.renderMode,
    renderAttempted: ladderResult.renderAttempted,
    extractor: readResult.extractor,
    escalated: ladderResult.escalated,
    escalationReason: ladderResult.escalationReason,
    initialFailureKind: ladderResult.initialFailureKind,
    initialFailureStage: ladderResult.initialFailureStage,
    cacheStatus,
    route: allowedUrl.origin,
    outcome: 'success',
    tookMs: Date.now() - startedAt,
    charCount: content.length,
    truncated,
  });

  const result = WebReadResultSchema.parse({
    data: {
      url: canonicalUrl,
      title: resolvedTitle,
      charCount: content.length,
      truncated,
      provider: ladderResult.selectedProvider,
      renderMode: readResult.renderMode,
      extractor: pdfText ? 'pdf_text_layer' : readResult.extractor,
      renderAttempted: ladderResult.renderAttempted,
      escalated: ladderResult.escalated,
      ...(ladderResult.escalationReason ? { escalationReason: ladderResult.escalationReason } : {}),
      ...(ladderResult.initialFailureKind
        ? { initialFailureKind: ladderResult.initialFailureKind }
        : {}),
      ...(ladderResult.initialFailureStage
        ? { initialFailureStage: ladderResult.initialFailureStage }
        : {}),
      ...(readResult.warnings.length > 0 ? { warnings: readResult.warnings } : {}),
      ...(readResult.resources && readResult.resources.length > 0
        ? { resources: readResult.resources }
        : {}),
      ...(readResult.images && readResult.images.length > 0 ? { images: readResult.images } : {}),
      ...(readResult.pageRights ? { page_rights: readResult.pageRights } : {}),
      ...(window
        ? {
            window: {
              offset: window.offset,
              end: window.end,
              total_chars: window.totalChars,
              ...(window.nextOffset !== undefined ? { next_offset: window.nextOffset } : {}),
              capture_truncated: captureTruncated,
            },
          }
        : {}),
      ...(textFind && params.find !== undefined
        ? {
            find: {
              query: params.find,
              hit_count: textFind.hitCount,
              hit_offsets: textFind.matches.map(match => match.offset),
              truncated: textFind.truncated,
            },
          }
        : {}),
      ...(pdfText?.find
        ? {
            find: {
              query: pdfText.find.query,
              hit_count: pdfText.find.hitCount,
              hit_pages: [...pdfText.find.hitPages],
              truncated: pdfText.find.truncated,
            },
          }
        : {}),
      ...(pdfText
        ? {
            pdf: {
              page_count: pdfText.pageCount,
              pages: { from: pdfText.from, to: pdfText.to },
              ...(pdfText.nextPages ? { next_pages: pdfText.nextPages } : {}),
              pages_without_text: [...pdfText.pagesWithoutText],
              complex_layout_pages: [...pdfText.complexLayoutPages],
            },
          }
        : {}),
      citations,
      evidence_store: { bundle_id: bundleId },
      cacheStatus,
      ...(file ? { file } : {}),
      ...(image ? { image } : {}),
    },
    observation,
    // 界面直接显示下载的图，和 generate_image 一样用本机路径；模型只看 observation。
    ...(image && saved && file
      ? { media: { path: saved.hostPath, media_type: IMAGE_MEDIA_TYPES[file.format as keyof typeof IMAGE_MEDIA_TYPES], width: image.width, height: image.height } }
      : {}),
  });
  return JSON.stringify(result);
}

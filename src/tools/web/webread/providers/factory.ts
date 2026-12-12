import { Logger } from '@shared/logger';
import {
  WebReadConfigurationError,
  type WebReadConfig,
  type WebReadCredentialReaderId,
} from '../definitions/webReadConfig';
import {
  WEB_READ_SERVICE_DEFINITIONS,
  type WebReadServiceRequest,
} from '../definitions/webReadService';
import { jinaReaderFetch, type JinaReaderEngine, type JinaReaderResult } from '../../../../infra/adapters/web-read/jinaReaderAdapter';
import { metasoReaderFetch, type MetasoReaderResult } from '../../../../infra/adapters/web-read/metasoReaderAdapter';
import { createWebReadResult } from '../functions/createWebReadResult';
import { LocalHttpProvider } from './localHttp';
import { LocalRenderProvider } from './localRender';
import type { WebReadParams, WebReadProvider } from './types';

const logger = new Logger('WebReadProviderFactory');

export interface WebReadProviderFactoryDependencies {
  readonly environment?: Readonly<Record<string, string | undefined>>;
}

/** 本地 HTTP 是读取阶梯的固定首跳，不依赖 Model Catalog 或外部凭证。 */
export function createLocalWebReadProvider(): WebReadProvider {
  return new LocalHttpProvider();
}

/** 本地 Chromium 是读取阶梯的按需第二跳，通过 port 使用 Electron 主进程实现。 */
export function createLocalRenderWebReadProvider(): WebReadProvider {
  return new LocalRenderProvider();
}

function resolveCredential(
  selection: WebReadConfig,
  reader: WebReadCredentialReaderId,
  environment: Readonly<Record<string, string | undefined>>,
): string | undefined {
  return selection.byokKey?.trim()
    || environment[WEB_READ_SERVICE_DEFINITIONS[reader].environmentVariable]?.trim();
}

export function hasWebReadFallbackCredential(
  reader: WebReadCredentialReaderId,
  dependencies: WebReadProviderFactoryDependencies = {},
): boolean {
  const environment = dependencies.environment ?? process.env;
  return Boolean(
    environment[WEB_READ_SERVICE_DEFINITIONS[reader].environmentVariable]?.trim(),
  );
}

/**
 * 按本次读取捕获的显式配置创建唯一托管 Reader，不按 Registry 顺序 fallback。
 * 调用方只应在读取阶梯真正进入托管分支时调用本函数。
 */
export function createWebReadProvider(
  selection: WebReadConfig,
  dependencies: WebReadProviderFactoryDependencies = {},
): WebReadProvider {
  if (selection.managedReader === 'none') {
    throw new WebReadConfigurationError('managed_disabled', '未启用第三方网页解析。');
  }
  const environment = dependencies.environment ?? process.env;
  const definition = WEB_READ_SERVICE_DEFINITIONS[selection.managedReader];
  const apiKey = resolveCredential(selection, selection.managedReader, environment);
  if (!apiKey) {
    throw new WebReadConfigurationError(
      'missing_credentials',
      `${selection.managedReader === 'metaso_reader' ? '秘塔' : 'Jina'}网页解析 API Key 未配置。请在“网络搜索”设置中填写 Key。`,
    );
  }
  const selectedConfig: WebReadServiceRequest = {
    serviceId: definition.id,
    baseUrl: definition.baseUrl,
    apiKey,
  };
  logger.info('[createWebReadProvider] 选择 provider', {
    operation: 'read',
    provider: selection.managedReader,
    credentialSource: selection.byokKey ? 'stored_byok' : 'environment',
  });
  return createWebReadProviderFromConfig(selectedConfig);
}

function managedReader(
  name: string,
  fetch: (params: WebReadParams) => Promise<MetasoReaderResult | JinaReaderResult>,
): WebReadProvider {
  return {
    name,
    async read(params) {
      const result = await fetch(params);
      return createWebReadResult({
        url: params.url,
        status: 200,
        contentType: 'text/markdown',
        title: result.title,
        content: result.content,
        contentFormat: 'markdown',
        extractor: name,
        renderMode: 'managed',
        provider: name,
        maxChars: params.maxChars,
        rawLength: result.charCount,
        latencyMs: result.tookMs,
        // 只有 Jina 返回最终地址和计费信息；零 token 与未报告不同。
        ...('url' in result ? {
          finalUrl: result.url,
          publishedAt: result.publishedAt,
          tokenCount: result.tokenCount,
          ...(result.tokenCount !== undefined
            ? { estimatedCost: result.tokenCount * 0.05 / 1_000_000 }
            : {}),
        } : {}),
      });
    },
  };
}

export function createJinaReaderProvider(
  { baseUrl: apiBase, apiKey }: WebReadServiceRequest,
  engine: JinaReaderEngine = 'direct',
): WebReadProvider {
  if (!apiKey) throw new Error('Jina Reader API Key 未配置。');
  return managedReader(`jina_reader_${engine}`, ({ url, signal }) =>
    jinaReaderFetch({ apiBase, apiKey, request: { url, engine }, signal }));
}

const readers: Record<WebReadCredentialReaderId, (config: WebReadServiceRequest) => WebReadProvider> = {
  jina_reader: createJinaReaderProvider,
  metaso_reader({ baseUrl: apiBase, apiKey }) {
    if (!apiKey) throw new Error('秘塔 Reader API Key 未配置。');
    return managedReader('metaso_reader', ({ url, signal }) =>
      metasoReaderFetch({ apiBase, apiKey, request: { url }, signal }));
  },
};

export function createWebReadProviderFromConfig(config: WebReadServiceRequest): WebReadProvider {
  if (!Object.prototype.hasOwnProperty.call(readers, config.serviceId)) {
    throw new WebReadConfigurationError('invalid_config', `不支持的 Web Read serviceId: "${config.serviceId}"。`);
  }
  return readers[config.serviceId](config);
}

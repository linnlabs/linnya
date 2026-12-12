import { Logger } from '@shared/logger';
import {
  WebSearchConfigurationError,
  type WebSearchConfig,
  type WebSearchEngineId,
} from '../definitions/webSearchConfig';
import {
  WEB_SEARCH_SERVICE_DEFINITIONS,
  type WebSearchServiceRequest,
} from '../definitions/webSearchService';
import { getWebSearchConfig } from '../ports/webSearchConfigReader';
import { baiduQianfanWebSearch, type BaiduQianfanSearchRecencyFilter } from '../../../../infra/adapters/web-search/baiduQianfanWebSearchAdapter';
import { duckDuckGoSearch } from '../../../../infra/adapters/web-search/duckDuckGoSearchAdapter';
import { jinaSearch } from '../../../../infra/adapters/web-search/jinaSearchAdapter';
import { parallelFreeSearch } from '../../../../infra/adapters/web-search/parallelFreeSearchAdapter';
import { searxngSearch, type SearXNGSearchDependencies } from '../../../../infra/adapters/web-search/searxngSearchAdapter';
import { serperSearch } from '../../../../infra/adapters/web-search/serperSearchAdapter';
import { tavilySearch } from '../../../../infra/adapters/web-search/tavilySearchAdapter';
import { createSearchResults, type SearchResultCandidate } from '../functions/createSearchResults';
import { defaultKeySourceForEngine } from '../functions/defaultWebSearchKeySource';
import { isWebSearchEngineId } from '../functions/normalizeWebSearchConfig';
import { bucketRecency, describeBucketedRecency, describeSearchConditions, toEndpointIdentity } from '../functions/searchConditions';
import type { WebSearchParams, WebSearchProvider } from './types';

const logger = new Logger('WebSearchProviderFactory');

export interface WebSearchProviderFactoryDependencies {
  readonly environment?: Readonly<Record<string, string | undefined>>;
}

function createDirectProviderConfig(
  selection: WebSearchConfig,
  env: Readonly<Record<string, string | undefined>>,
): WebSearchServiceRequest {
  if (defaultKeySourceForEngine(selection.engine) !== 'byok') {
    throw new WebSearchConfigurationError('invalid_config', `搜索引擎 ${selection.engine} 不支持 BYOK。`);
  }
  const definition = WEB_SEARCH_SERVICE_DEFINITIONS[selection.engine];
  const environmentVariable = definition.environmentVariable;
  const apiKey = selection.byokKey?.trim()
    || (environmentVariable ? env[environmentVariable]?.trim() : undefined);
  if (!apiKey) {
    throw new WebSearchConfigurationError(
      'missing_credentials',
      `${definition.displayName} API Key 未配置。请在网络搜索设置中填写 Key。`,
    );
  }
  return { serviceId: selection.engine, baseUrl: definition.baseUrl, apiKey };
}

/**
 * 按“调用方显式选择 > 已安装配置 > 产品默认”创建单一 Provider。
 * 请求失败由该 Provider 原样返回，工厂不会静默切换到其他引擎。
 */
export function createWebSearchProvider(
  explicitSelection?: WebSearchConfig,
  dependencies: WebSearchProviderFactoryDependencies = {},
): WebSearchProvider {
  const selection = explicitSelection ?? getWebSearchConfig();
  const environment = dependencies.environment ?? process.env;
  let config: WebSearchServiceRequest;

  if (selection.keySource === 'byok') {
    config = createDirectProviderConfig(selection, environment);
  } else {
    switch (selection.engine) {
      case 'parallel_free':
      case 'duckduckgo':
        config = { serviceId: selection.engine, baseUrl: '' };
        break;
      case 'searxng':
        if (!selection.searxngBaseUrl) {
          throw new WebSearchConfigurationError('invalid_config', 'SearXNG 需要填写自托管服务地址。');
        }
        config = { serviceId: selection.engine, baseUrl: selection.searxngBaseUrl };
        break;
      default:
        throw new WebSearchConfigurationError(
          'invalid_config',
          `搜索引擎 ${selection.engine} 不支持无 Key 模式。`,
        );
    }
  }

  logger.info('[createWebSearchProvider] 选择 provider', {
    operation: 'search',
    engine: selection.engine,
    keySource: selection.keySource,
    serviceId: config.serviceId,
  });
  return createWebSearchProviderFromConfig(config);
}

const DEFAULT_BLOCKED_HOSTS = new Set<string>(['baijiahao.baidu.com']);

function toRecencyFilter(recencyDays: number | undefined): BaiduQianfanSearchRecencyFilter | undefined {
  if (typeof recencyDays !== 'number' || !Number.isFinite(recencyDays) || recencyDays <= 0) return undefined;

  // 中文备注：千帆接口使用离散枚举；这里按“最接近且不低估”映射。
  if (recencyDays <= 7) return 'week';
  if (recencyDays <= 30) return 'month';
  if (recencyDays <= 180) return 'semiyear';
  if (recencyDays <= 365) return 'year';
  return undefined;
}

function buildSearchQuery(params: WebSearchParams): string {
  return params.site ? `site:${params.site} ${params.query}` : params.query;
}

/** 免 Key MCP 没有结构化过滤，条件只能写成 objective 里的偏好句。 */
function buildObjective(params: WebSearchParams): string {
  const parts = [params.query];
  if (params.site) parts.push(`优先查找 ${params.site} 域名中的资料。`);
  if (params.recencyDays) parts.push(`优先查找最近 ${params.recencyDays} 天发布或更新的资料。`);
  if (params.language) parts.push(`优先返回 ${params.language} 内容。`);
  return parts.join(' ');
}

const MAX_SNIPPET_CHARS = 1_200;
const SITE_OPERATOR = { execution: 'applied', detail: 'via site: operator' } as const;

interface SearchEngine {
  readonly name: string;
  conditions(params: WebSearchParams): Parameters<typeof describeSearchConditions>[1];
  search(params: WebSearchParams): Promise<{ tookMs: number; candidates: SearchResultCandidate[] }>;
}

function bindSearchEngine(baseUrl: string, engine: SearchEngine): WebSearchProvider {
  const { name } = engine;
  return {
    name,
    endpoint: toEndpointIdentity(baseUrl, name),
    describeConditions: params => describeSearchConditions(params, engine.conditions(params)),
    async search(params) {
      const { candidates, tookMs } = await engine.search(params);
      // 请求可附加站点或偏好句，但排名、引用和缓存始终使用原始查询词。
      return createSearchResults({ query: params.query, provider: name, cached: false, latencyMs: tookMs, candidates });
    },
  };
}

function requireKey(config: WebSearchServiceRequest, label: string): string {
  if (!config.apiKey) throw new Error(`${label} API Key 未配置。`);
  return config.apiKey;
}

export function createSearXNGProvider(
  { baseUrl: apiBase }: Pick<WebSearchServiceRequest, 'baseUrl'>,
  dependencies: SearXNGSearchDependencies = {},
): WebSearchProvider {
  return bindSearchEngine(apiBase, {
    name: 'searxng',
    conditions: params => ({
      site: { execution: 'preference', detail: 'via site: operator; depends on the instance engines' },
      recency_days: describeBucketedRecency(params.recencyDays),
      language: 'applied',
    }),
    async search(params) {
      const { items, tookMs } = await searxngSearch({
        apiBase, query: buildSearchQuery(params), language: params.language,
        recencyDays: params.recencyDays, signal: params.signal,
      }, dependencies);
      return {
        tookMs,
        candidates: items.slice(0, params.topK ?? 10).map(({ url, title, snippet, publishedAt, score }) =>
          ({ url, title, snippet, publishedAt, providerScore: score })),
      };
    },
  });
}

const engines: Record<WebSearchEngineId, (config: WebSearchServiceRequest) => WebSearchProvider> = {
  searxng: createSearXNGProvider,
  parallel_free: ({ baseUrl: apiBase }) => bindSearchEngine(apiBase, {
    name: 'parallel_free',
    conditions: () => ({ site: 'preference', recency_days: 'preference', language: 'preference' }),
    async search(params) {
      const { items, tookMs } = await parallelFreeSearch({
        apiBase, query: buildObjective(params), searchQuery: buildSearchQuery(params), signal: params.signal,
      });
      return {
        tookMs,
        candidates: items.slice(0, params.topK ?? 10).map(({ url, title, excerpts, publishedAt }) =>
          ({ url, title, snippet: excerpts.join('\n\n').slice(0, MAX_SNIPPET_CHARS), publishedAt })),
      };
    },
  }),
  duckduckgo: ({ baseUrl: apiBase }) => bindSearchEngine(apiBase, {
    name: 'duckduckgo',
    conditions({ language, recencyDays }) {
      const region = language?.toLowerCase() ?? '';
      return {
        site: SITE_OPERATOR,
        recency_days: describeBucketedRecency(recencyDays),
        language: region.startsWith('zh') || region.startsWith('en')
          ? { execution: 'preference', detail: 'as search region' }
          : 'unsupported',
      };
    },
    async search(params) {
      const { items, tookMs } = await duckDuckGoSearch({
        apiBase, query: buildSearchQuery(params), language: params.language,
        recencyDays: params.recencyDays, signal: params.signal,
      });
      return { tookMs, candidates: items.slice(0, params.topK ?? 10) };
    },
  }),
  serper(config) {
    const apiKey = requireKey(config, 'Serper');
    const apiBase = config.baseUrl;
    return bindSearchEngine(apiBase, {
      name: 'serper',
      // hl 影响排序，不保证结果使用指定语言。
      conditions: params => ({
        site: SITE_OPERATOR, recency_days: describeBucketedRecency(params.recencyDays), language: 'preference',
      }),
      async search(params) {
        const { organic, tookMs } = await serperSearch({
          apiBase, apiKey, signal: params.signal,
          request: {
            query: buildSearchQuery(params), topK: params.topK ?? 10,
            language: params.language, timeRange: bucketRecency(params.recencyDays),
          },
        });
        return {
          tookMs,
          candidates: organic.map(({ title, link, snippet, publishedAt }) => ({ title, url: link, snippet, publishedAt })),
        };
      },
    });
  },
  jina_search(config) {
    const apiKey = requireKey(config, 'Jina Search');
    const apiBase = config.baseUrl;
    return bindSearchEngine(apiBase, {
      name: 'jina_search',
      conditions: () => ({ site: SITE_OPERATOR, recency_days: 'unsupported', language: 'unsupported' }),
      async search(params) {
        const { items, tookMs } = await jinaSearch({ apiBase, apiKey, query: buildSearchQuery(params), signal: params.signal });
        return {
          tookMs,
          candidates: items.slice(0, params.topK ?? 10).map(({ title, url, description, content }) =>
            ({ title, url, snippet: (description || content).slice(0, MAX_SNIPPET_CHARS) })),
        };
      },
    });
  },
  tavily(config) {
    const apiKey = requireKey(config, 'Tavily');
    const apiBase = config.baseUrl;
    return bindSearchEngine(apiBase, {
      name: 'tavily',
      conditions: params => ({
        site: 'applied', recency_days: describeBucketedRecency(params.recencyDays), language: 'unsupported',
      }),
      async search({ query, topK, site, recencyDays, signal }) {
        const { items, tookMs } = await tavilySearch({
          apiBase, apiKey, query, topK: topK ?? 10, site, timeRange: bucketRecency(recencyDays), signal,
        });
        return {
          tookMs,
          candidates: items.map(({ title, url, content, score }) =>
            ({ title, url, snippet: content.slice(0, MAX_SNIPPET_CHARS), providerScore: score })),
        };
      },
    });
  },
  baidu_qianfan(config) {
    const apiKey = requireKey(config, '百度千帆 web_search');
    const apiBase = config.baseUrl;
    return bindSearchEngine(apiBase, {
      name: 'baidu_qianfan_web_search',
      conditions({ recencyDays }) {
        const filter = toRecencyFilter(recencyDays);
        return {
          site: 'applied',
          recency_days: filter
            ? { execution: 'applied', detail: `as past ${filter}` }
            : { execution: 'unsupported', detail: 'longer than the largest time range this service offers' },
          language: 'unsupported',
        };
      },
      async search({ query, topK = 10, site, recencyDays, signal }) {
        const { references, tookMs } = await baiduQianfanWebSearch({
          apiBase, apiKey, signal, request: { query, topK, site, recencyFilter: toRecencyFilter(recencyDays) },
        });
        const candidates = references.filter(ref => {
          if (ref.type !== 'web') return false;
          try {
            return !DEFAULT_BLOCKED_HOSTS.has(new URL(ref.url).hostname);
          } catch {
            // 上游的异常 URL 仍交给统一结果映射，不按黑名单误删。
            return true;
          }
        }).map(({ title, url, content, date }) => ({ title, url, snippet: content, publishedAt: date }));
        return { tookMs, candidates };
      },
    });
  },
};

export function createWebSearchProviderFromConfig(config: WebSearchServiceRequest): WebSearchProvider {
  if (!isWebSearchEngineId(config.serviceId)) {
    throw new WebSearchConfigurationError('invalid_config', `不支持的 Web Search serviceId: "${config.serviceId}"。`);
  }
  return engines[config.serviceId](config);
}

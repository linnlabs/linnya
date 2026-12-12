import { isRecord } from '@linnya/foundation';
import { z } from 'zod';
import {
  WEB_SEARCH_ENGINE_IDS,
  WEB_SEARCH_KEY_SOURCES,
  type WebSearchConfig,
  type WebSearchConfigView,
} from '../../../../src/tools/web/websearch/definitions/webSearchConfig';
import { createWebConfigGateway, type WebConfigGatewayResult } from './createWebConfigGateway';

const engineId = z.enum(WEB_SEARCH_ENGINE_IDS);
const engineView = z.object({
  keySource: z.enum(WEB_SEARCH_KEY_SOURCES),
  hasByokKey: z.boolean(),
  searxngBaseUrl: z.unknown().optional(),
}).transform(({ searxngBaseUrl, ...view }) => ({
  ...view,
  ...(typeof searxngBaseUrl === 'string' ? { searxngBaseUrl } : {}),
}));
const configView = z.object({
  engine: engineId,
  // 沿用只读取已知引擎的投影；不让未知条目或明文凭据进入设置。
  engines: z.preprocess(
    value => isRecord(value)
      ? Object.fromEntries(WEB_SEARCH_ENGINE_IDS.filter(id => value[id] !== undefined).map(id => [id, value[id]]))
      : value,
    z.partialRecord(engineId, engineView),
  ),
}).refine(view => view.engines[view.engine] !== undefined);
const connection = z.object({ provider: z.string(), resultCount: z.number(), tookMs: z.number() });

export type WebSearchConnectionTestResult = Readonly<z.infer<typeof connection>>;
export type WebSearchConfigGatewayResult<T> = WebConfigGatewayResult<T>;

export const webSearchConfigGateway = createWebConfigGateway<WebSearchConfig, WebSearchConfigView, WebSearchConnectionTestResult>(
  'web-search-config', configView, connection, '主进程返回了无效的网络搜索配置响应。',
);

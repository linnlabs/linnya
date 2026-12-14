/**
 * 规范化 Web Citation 的稳定 URL。
 *
 * Markdown 作者可以使用带追踪参数或片段的普通链接，但来源接纳必须与 Web producer
 * 使用同一套身份归一规则，才能把链接安全映射到当前 Conversation 已取得的来源快照。
 */
const TRACKING_PARAMS = new Set<string>([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'ref',
  'fbclid',
  'gclid',
  'gclsrc',
  'dclid',
  'msclkid',
  'twclid',
  'mc_cid',
  'mc_eid',
]);

/** 只解码参数名来识别追踪项。整串序列化会把裸参数补上等号、把 %20 改成 +，导致不同页面共用引用。 */
function filterQuery(source: string): string {
  const separator = source.indexOf('?');
  if (separator < 0) return '';
  const retained = source.slice(separator + 1).split('&').filter(field => {
    const [name] = new URLSearchParams(`?${field}`).keys();
    return name === undefined || !TRACKING_PARAMS.has(name);
  }).join('&');
  return retained ? `?${retained}` : '';
}

/**
 * 普通锚点和空根壳并入主页面，SPA 路由保留路径与功能查询参数；二级锚点不属于路由。
 * 传入的必须是 URL 解析器给出的 hash，中文和空格已按标准编码。
 */
function normalizeSpaHashFragment(hash: string): string {
  if (!hash.startsWith('#/') && !hash.startsWith('#!/')) return '';
  const prefix = hash.startsWith('#!/') ? '#!' : '#';
  const [route = '/'] = hash.slice(prefix.length).split('#', 1);
  const [path = '/'] = route.split('?', 1);
  const normalizedPath = path.replace(/\/+$/, '') || '/';
  const query = filterQuery(route);
  if (normalizedPath === '/' && !query) return '';
  return `${prefix}${normalizedPath}${query}`;
}

export function hasSpaHashRouteUrl(rawUrl: string): boolean {
  try {
    return normalizeSpaHashFragment(new URL(rawUrl).hash) !== '';
  } catch {
    return false;
  }
}

export function normalizeCitationWebUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    // 查询串取解析器给出的 search / hash：中文和空格已按 URL 标准百分号编码，模型写的中文链接
    // 与搜索结果里的编码链接是同一请求，必须得到同一身份。解析器不会把 + 改成 %20，也不会给
    // 裸参数补等号，这两种写法服务端或路由可能区别对待，所以保持原样。
    const query = filterQuery(url.search);
    const route = normalizeSpaHashFragment(url.hash);
    url.search = '';
    url.hash = '';
    return url.href + query + route;
  } catch {
    return rawUrl;
  }
}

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

/** 普通锚点和空根壳并入主页面，SPA 路径仍按标准 URL 规则处理。 */
function normalizeSpaHashFragment(hash: string, originalFragment: string): string {
  if (!hash.startsWith('#/') && !hash.startsWith('#!/')) return '';
  const prefix = hash.startsWith('#!/') ? '#!' : '#';
  const [path = '/'] = hash.slice(prefix.length).split(/[?#]/, 1);
  const normalizedPath = path.replace(/\/+$/, '') || '/';
  const query = filterQuery(originalFragment);
  if (normalizedPath === '/' && !query) return '';
  return `${prefix}${normalizedPath}${query}`;
}

export function hasSpaHashRouteUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    const [, fragment = ''] = url.hash.split('#', 2);
    return normalizeSpaHashFragment(url.hash, fragment) !== '';
  } catch {
    return false;
  }
}

export function normalizeCitationWebUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    // URL 的 search/hash getter 已把中文百分号编码，查询字段要从原串读取。
    // 与 URL 解析器一样移除换行和制表符，二级锚点不属于 SPA 路由。
    const [page = '', fragment = ''] = rawUrl.trim().replace(/[\t\n\r]/g, '').split('#', 2);
    const route = normalizeSpaHashFragment(url.hash, fragment);
    url.search = '';
    url.hash = '';
    return url.href + filterQuery(page) + route;
  } catch {
    return rawUrl;
  }
}

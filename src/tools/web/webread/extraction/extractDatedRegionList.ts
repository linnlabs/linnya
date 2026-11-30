const DATE_ONLY = /^(?:19|20)\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}日?$/;
const EXCLUDED_CHROME = 'header, [role="banner"], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';

interface DatedEntry {
  readonly title: string;
  readonly date: string;
}

/** 一行只对应一篇公告：所有链接指向同一地址（响应式页面会为不同屏宽各放一份），去掉链接文字后只剩日期。 */
function readDatedEntry(row: Element): { readonly href: string; readonly entry: DatedEntry } | undefined {
  const links = [...row.querySelectorAll('a[href]')];
  const href = links[0]?.getAttribute('href');
  if (!href || links.some(link => link.getAttribute('href') !== href)) return undefined;
  const title = links[0]?.textContent?.trim();
  if (!title) return undefined;
  let remainder = row.textContent ?? '';
  for (const link of links) remainder = remainder.replace(link.textContent ?? '', '');
  const date = remainder.trim();
  return DATE_ONLY.test(date) ? { href, entry: { title, date } } : undefined;
}

/**
 * 旧式门户和部委列表页发布公告：有的包在命名 region 和布局表里，有的只是普通 ul。
 * 同一命名 region 里的条目算一组；没有 region 时，同一容器下同标签、同 class 的兄弟列表算一组
 * （财政部等把一页公告分成几个并列的 ul）。取条目最多的一组，只保留同一行明确对应的标题、地址和日期；
 * 导航、栏目菜单没有日期不会入选，侧栏的少量“热点”列表比不过主列表。
 */
export function extractDatedRegionList(document: Document): Element | undefined {
  const groups = new Map<Element, Map<string, Map<string, DatedEntry>>>();
  for (const row of document.querySelectorAll('tr, li')) {
    // 页头的日期和另一行的菜单链接不能拼成一条公告；外层布局行也不能重复捕获内层条目。
    if (row.querySelector('tr, li') || row.closest(EXCLUDED_CHROME)) continue;
    const region = row.closest('[role="region"][aria-label], [role="region"][aria-labelledby]');
    const list = row.parentElement;
    const container = region ?? list?.parentElement;
    const dated = container ? readDatedEntry(row) : undefined;
    if (!container || !list || !dated) continue;
    const signature = region ? '' : `${list.tagName}.${list.getAttribute('class') ?? ''}`;
    const bySignature = groups.get(container) ?? new Map<string, Map<string, DatedEntry>>();
    const entries = bySignature.get(signature) ?? new Map<string, DatedEntry>();
    if (!entries.has(dated.href)) entries.set(dated.href, dated.entry);
    bySignature.set(signature, entries);
    groups.set(container, bySignature);
  }
  let best = new Map<string, DatedEntry>();
  for (const bySignature of groups.values())
    for (const entries of bySignature.values()) if (entries.size > best.size) best = entries;
  if (best.size < 3) return undefined;
  const list = document.createElement('ul');
  for (const [href, { title, date }] of best) {
    const link = document.createElement('a');
    link.setAttribute('href', href);
    link.textContent = title;
    const item = document.createElement('li');
    item.append(link, ` ${date}`);
    list.appendChild(item);
  }
  return list;
}

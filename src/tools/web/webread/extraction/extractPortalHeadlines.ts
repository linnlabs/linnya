/** 首页可以由多个栏目组成；详情页和分页列表中的推荐链接不能取代原文。 */
export function isPortalHome(url?: string): boolean {
  const page = url ? URL.parse(url) : null;
  return page !== null && /^\/(?:index\.html?)?$/i.test(page.pathname);
}

function label(element: Element): string {
  return (element.textContent ?? '').replace(/\s+/gu, ' ').trim();
}

function headlineLink(document: Document, href: string, text: string): Element {
  const link = document.createElement('a');
  link.setAttribute('href', href);
  link.textContent = text;
  return link;
}

/** 只取相邻标题领起的列表。标题与列表间允许纯图封面，不跨越其他栏目或容器借用标题。 */
export function extractPortalHeadlines(document: Document): Element | undefined {
  const columns = document.createElement('div');
  const seen = new Set<string>();
  let count = 0;
  for (const list of document.querySelectorAll('ul, ol')) {
    if (list.closest('header, [role="banner"], [role="dialog"], [aria-modal="true"]')) continue;
    let heading = list.previousElementSibling;
    if (heading?.matches('a') && !label(heading)) heading = heading.previousElementSibling;
    if (!heading?.matches('h1, h2, h3, h4, h5, h6') || !label(heading)) continue;

    const entries = new Map<string, string>();
    for (const row of list.children) {
      const link = row.querySelector('a[href]');
      const href = link?.getAttribute('href');
      if (!link || !href || !row.matches('li') || row.querySelector('li') || seen.has(href)) continue;
      // 只有整行是一个标题链接时才算条目，忽略混有多个入口或正文的行。
      const text = label(link);
      if (text && label(row) === text) entries.set(href, text);
    }
    // 链接密集的短菜单和真正的新闻栏结构相同，须同时有多条不同地址和足量标题文字。
    const titleChars = [...entries.values()].reduce((sum, text) => sum + text.length, 0);
    if (entries.size < 2 || titleChars < 12 * entries.size) continue;

    const title = document.createElement('h2');
    const sectionLink = heading.querySelector('a[href]');
    const sectionHref = sectionLink?.getAttribute('href');
    if (sectionHref && sectionLink && label(sectionLink) === label(heading)) title.appendChild(headlineLink(document, sectionHref, label(heading)));
    else title.textContent = label(heading);
    const items = document.createElement('ul');
    for (const [href, text] of entries) {
      const item = document.createElement('li');
      item.appendChild(headlineLink(document, href, text));
      items.appendChild(item);
      seen.add(href);
    }
    columns.append(title, items);
    count++;
  }
  return count >= 2 ? columns : undefined;
}

import { parseHtmlDocument } from 'src/shared/text/parseHtmlDocument';
import MarkdownIt from 'markdown-it';
import type { WebContentAssertion } from './read-cases';

export interface WebContentCheckResult {
  checked: number;
  failed: string[];
}

const markdown = new MarkdownIt({ html: true });
const normalizedText = (value: string): string => value.replace(/\s+/g, ' ').trim();

/** 对来源冻结的局部事实做确定性核对，不能用 Markdown 格式的存在替代内容正确。 */
export function inspectWebBenchmarkContent(
  content: string,
  assertions: readonly WebContentAssertion[],
) {
  const document = parseHtmlDocument(markdown.render(content));
  const excluded = 'head, nav, [role="navigation"], footer, aside, script, style, template, [hidden], [aria-hidden="true"]';
  for (const node of document.querySelectorAll(excluded)) node.remove();
  const visibleText = normalizedText(document.body.textContent);
  const normalizedBody = visibleText.toLowerCase();
  const linksWithHref = [...document.querySelectorAll('a[href]')];
  const failed = assertions.filter(assertion => {
    switch (assertion.kind) {
      case 'link':
        return !linksWithHref.some(node => node.getAttribute('href') === assertion.url);
      case 'code_contains':
        return ![...document.querySelectorAll('pre code')].some(node => node.textContent.includes(assertion.text));
      case 'code':
        return ![...document.querySelectorAll('pre')].some(node =>
          node.textContent.replace(/\r\n?/g, '\n').trimEnd() === assertion.text.trimEnd());
      case 'strikethrough':
        return ![...document.querySelectorAll('s, del, strike')].some(node =>
          normalizedText(node.textContent) === normalizedText(assertion.text));
      case 'table':
        return ![...document.querySelectorAll('table')].some(table => {
          const rows = [...table.querySelectorAll('tr')]
            .filter(row => row.closest('table') === table);
          return rows.length === assertion.rows.length && rows.every((row, rowIndex) => {
            const expected = assertion.rows[rowIndex];
            const cells = [...row.children].filter(cell => cell.matches('th, td'));
            return cells.length === expected.length && cells.every((cell, columnIndex) => {
              const value = expected[columnIndex];
              // 不展开跨度，避免错误摊平后数字仍全在、检查却假通过。
              return normalizedText(cell.textContent) === normalizedText(value.text)
                && Number(cell.getAttribute('rowspan') ?? 1) === (value.rowSpan ?? 1)
                && Number(cell.getAttribute('colspan') ?? 1) === (value.colSpan ?? 1);
            });
          });
        });
      case 'dated_page_links': {
        const links = new Set<string>();
        for (const link of linksWithHref) {
          const href = link.getAttribute('href') ?? '';
          if (!href.startsWith(assertion.urlPrefix) || !/\.html?$/i.test(href) || !link.textContent.trim()) continue;
          const row = link.closest('li, tr');
          if (!row || row.querySelectorAll('a[href]').length !== 1) continue;
          const label = document.importNode(row, true);
          for (const anchor of label.querySelectorAll('a')) anchor.remove();
          if (/20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}/.test(label.textContent)) links.add(href);
        }
        return links.size < 2;
      }
      case 'dated_document_link': {
        // 列表的业务事实是带日期的详情条目。只在同一行/条目里关联链接与日期。
        const date = /20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}/;
        return !linksWithHref.some(link => {
          const href = link.getAttribute('href') ?? '';
          if (!/^(?:https?:\/\/|\/[^/])/.test(href) || !/\.pdf(?:$|[?#])/i.test(href) || !link.textContent.trim()) return false;
          const entry = link.closest('tr, li, p');
          return entry !== null && date.test(entry.textContent);
        });
      }
      case 'text_present':
        return !normalizedBody.includes(normalizedText(assertion.text).toLowerCase());
      case 'text_absent':
        return normalizedBody.includes(normalizedText(assertion.text).toLowerCase());
    }
  }).map(assertion => assertion.id);
  const bodyVerified = !assertions.some(assertion => failed.includes(assertion.id)
    && (assertion.kind === 'text_present' || assertion.kind === 'text_absent' || assertion.kind === 'dated_document_link' || assertion.kind === 'dated_page_links'));
  return { visibleText, bodyVerified, contentChecks: { checked: assertions.length, failed } };
}

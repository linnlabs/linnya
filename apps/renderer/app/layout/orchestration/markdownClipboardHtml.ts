import type { MarkdownClipboardHtmlPort } from '@/shared/ports/markdownClipboardHtmlPort';

export function createMarkdownClipboardHtml(): MarkdownClipboardHtmlPort {
  return {
    async renderMarkdownClipboardHtml(params) {
      const { renderMarkdownClipboardHtml } = await import('@/domains/editor/document-export');
      return renderMarkdownClipboardHtml(params);
    },
  };
}

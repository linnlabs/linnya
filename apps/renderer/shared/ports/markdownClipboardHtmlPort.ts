import type { CitationHydrationData } from '@/shared/utils/citationHydration';

export interface RenderMarkdownClipboardHtmlParams {
  readonly markdown: string;
  /** 已接纳的引用来源快照，把 `[@ref]` 带着完整来源写进剪贴板 HTML。 */
  readonly citationHydration?: Readonly<Record<string, CitationHydrationData>>;
  readonly generateCitationId?: () => string;
}

/** 按 Markdown 源内容生成可贴进外部应用与 Linnya 文档的富剪贴板 HTML。 */
export interface MarkdownClipboardHtmlPort {
  renderMarkdownClipboardHtml(params: RenderMarkdownClipboardHtmlParams): Promise<string>;
}

let registeredPort: MarkdownClipboardHtmlPort | null = null;

export function registerMarkdownClipboardHtmlPort(port: MarkdownClipboardHtmlPort): void {
  registeredPort = port;
}

export function getMarkdownClipboardHtmlPort(): MarkdownClipboardHtmlPort {
  if (!registeredPort) {
    throw new Error('[markdownClipboardHtmlPort] port has not been registered');
  }
  return registeredPort;
}

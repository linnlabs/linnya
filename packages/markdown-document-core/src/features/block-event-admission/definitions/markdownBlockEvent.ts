/** parser-wasm 输出的块事件；后端与 Renderer 各自加载解析器，产出同一种结构。 */
export interface MarkdownFragmentMark {
  type: string;
  attrs?: Record<string, unknown> | null;
}

export interface MarkdownContentFragment {
  type: string;
  text?: string | null;
  marks?: MarkdownFragmentMark[] | null;
  attrs?: Record<string, unknown> | null;
}

export interface MarkdownBlockEvent {
  block_type: string;
  structured_content?: MarkdownContentFragment[] | null;
  raw_content_fallback?: string | null;
  language?: string | null;
  level?: number | null;
  list_type?: string | null;
  list_level?: number | null;
  attrs?: unknown;
}

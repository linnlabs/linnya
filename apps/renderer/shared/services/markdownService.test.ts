// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

const initWasmParserMock = vi.fn<() => Promise<void>>();
const parseMarkdownMock = vi.fn<(text: string, mode: string) => unknown>();
const streamingInstances: Array<{
  process_chunk: ReturnType<typeof vi.fn>;
  finalize_parsing: ReturnType<typeof vi.fn>;
  free: ReturnType<typeof vi.fn>;
}> = [];

class FakeStreamingParser {
  process_chunk = vi.fn(() => [{ block_type: 'Paragraph', raw_content_fallback: 'chunk' }]);
  finalize_parsing = vi.fn(() => [{ block_type: 'Paragraph', raw_content_fallback: 'final' }]);
  free = vi.fn();

  constructor() {
    streamingInstances.push(this);
  }
}

vi.mock('parser-wasm', () => ({
  default: (...args: []) => initWasmParserMock(...args),
  parse_markdown: (text: string, mode: string) => parseMarkdownMock(text, mode),
  StreamingParser: FakeStreamingParser,
}));

describe('markdownService WASM 惰性初始化', () => {
  beforeEach(() => {
    vi.resetModules();
    initWasmParserMock.mockReset().mockResolvedValue(undefined);
    parseMarkdownMock.mockReset().mockReturnValue('<p>ok</p>');
    streamingInstances.length = 0;
  });

  it('导入模块时不触发 WASM 初始化，首次解析时才按需初始化并复用实例', async () => {
    const service = await import('./markdownService.js');

    expect(initWasmParserMock).not.toHaveBeenCalled();
    expect(streamingInstances).toHaveLength(0);

    const html = await service.parseMarkdown('hello', 'html');
    expect(html).toBe('<p>ok</p>');
    expect(initWasmParserMock).toHaveBeenCalledTimes(1);
    // 探测实例在初始化结束后立刻释放，不遗留 WASM 线性内存。
    expect(streamingInstances).toHaveLength(1);
    expect(streamingInstances[0]?.free).toHaveBeenCalledTimes(1);

    const blocks = await service.parseMarkdownToBlocksByStreaming('# title');
    expect(blocks).toHaveLength(2);
    expect(initWasmParserMock).toHaveBeenCalledTimes(1);
    expect(streamingInstances).toHaveLength(2);
    expect(streamingInstances[1]?.free).toHaveBeenCalledTimes(1);
  });

  it('连续投递后立即收尾仍按序解析，分片切开的字符在传给 WASM 前重新配对', async () => {
    const service = await import('./markdownService.js');
    await service.initializeNewStreamingParser();
    const source = '<div>\r\n😀\r\n</div>';
    const split = source.indexOf('😀') + 1;
    await Promise.all([
      service.processChunkWithStreamingParser(source.slice(0, split)),
      service.processChunkWithStreamingParser(source.slice(split)),
      service.finalizeStreamingParsing(),
    ]);
    const parser = streamingInstances[1];
    expect(parser?.process_chunk.mock.calls).toEqual([['<div>\r\n'], ['😀\r\n</div>']]);
    expect(parser?.finalize_parsing).toHaveBeenCalledTimes(1);
    expect(parser?.free).toHaveBeenCalledTimes(1);
  });

  it('初始化失败时拒绝当前与后续解析请求而不重复加载', async () => {
    initWasmParserMock.mockRejectedValueOnce(new Error('wasm compile failed'));
    const service = await import('./markdownService.js');

    expect(initWasmParserMock).not.toHaveBeenCalled();
    await expect(service.parseMarkdown('hello', 'html')).rejects.toThrow('wasm compile failed');
    await expect(service.parseMarkdownToBlocksByStreaming('hello')).rejects.toThrow('wasm compile failed');
    expect(initWasmParserMock).toHaveBeenCalledTimes(1);
  });
});

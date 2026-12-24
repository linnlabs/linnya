// @vitest-environment jsdom
import type { JSONContent } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Editor } from '@tiptap/vue-3';
import { createPinia, setActivePinia } from 'pinia';
import { ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { activeDocument, embedImageBytesMock, pickAndEmbedImageMock } = vi.hoisted(() => ({
  activeDocument: { currentFilePath: 'doc-paste-test' },
  embedImageBytesMock: vi.fn(),
  pickAndEmbedImageMock: vi.fn(),
}));

vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: {} }));
vi.mock('@/shared/services/markdownService', () => ({
  parseMarkdown: vi.fn(),
  parseMarkdownToBlocksByStreaming: vi.fn(),
}));
vi.mock('@/app/active-document', () => ({
  useFileStore: () => activeDocument,
}));
vi.mock('@tiptap/vue-3', async () => {
  const actual = await vi.importActual<typeof import('@tiptap/vue-3')>('@tiptap/vue-3');
  return {
    ...actual,
    VueNodeViewRenderer: vi.fn(() => () => ({ dom: document.createElement('div') })),
  };
});

import { getAllExtensions } from '../../core/extensionRegistry';

// 1x1 透明 PNG
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

class TestClipboardEvent extends Event {
  readonly clipboardData: {
    getData: (type: string) => string;
    setData: (type: string, value: string) => void;
    clearData: () => void;
    readonly types: string[];
    readonly files: File[];
  };

  constructor(
    type: string,
    options: { html?: string; plain?: string; files?: File[] } = {},
  ) {
    super(type, { bubbles: true, cancelable: true });
    const values = new Map<string, string>();
    if (options.html !== undefined) values.set('text/html', options.html);
    if (options.plain !== undefined) values.set('text/plain', options.plain);
    const files = options.files ?? [];
    this.clipboardData = {
      getData: (key: string) => values.get(key) ?? '',
      setData: (key: string, value: string) => { values.set(key, value); },
      clearData: () => { values.clear(); },
      get types() {
        const keys = [...values.keys()];
        if (files.length > 0) keys.push('Files');
        return keys;
      },
      files,
    };
  }
}

const editors: Editor[] = [];

function createTestEditor(content?: JSONContent[]): Editor {
  const pinia = createPinia();
  setActivePinia(pinia);
  const editor = new Editor({
    extensions: getAllExtensions({ layoutManagerInstance: ref(null), findReplaceStore: null }),
    content: {
      type: 'doc',
      content: content ?? [
        {
          type: 'rootBlock',
          attrs: { id: 'root-init' },
          content: [{ type: 'baseBlock', attrs: { id: 'block-init' } }],
        },
      ],
    },
  });
  editors.push(editor);
  editor.commands.setTextSelection(2);
  return editor;
}

function dispatchHtmlPaste(
  editor: Editor,
  html: string,
  extra?: { plain?: string; files?: File[] },
): TestClipboardEvent {
  const event = new TestClipboardEvent('paste', {
    html,
    plain: extra?.plain,
    files: extra?.files,
  });
  editor.view.dom.dispatchEvent(event);
  return event;
}

function collectNodes(doc: ProseMirrorNode, typeName: string): ProseMirrorNode[] {
  const found: ProseMirrorNode[] = [];
  doc.descendants(node => {
    if (node.type.name === typeName) found.push(node);
  });
  return found;
}

function collectLinks(doc: ProseMirrorNode): Array<{ text: string; href: string }> {
  const links: Array<{ text: string; href: string }> = [];
  doc.descendants(node => {
    if (!node.isText || !node.text) return;
    const linkMark = node.marks.find(mark => mark.type.name === 'link');
    if (linkMark) {
      links.push({ text: node.text, href: String(linkMark.attrs.href) });
    }
  });
  return links;
}

beforeEach(() => {
  activeDocument.currentFilePath = 'doc-paste-test';
  embedImageBytesMock.mockReset();
  pickAndEmbedImageMock.mockReset();
  embedImageBytesMock.mockResolvedValue({
    success: true,
    locator: 'media://load/doc-image/embedded-test-png',
    fileName: 'embedded.png',
  });
  vi.stubGlobal('ClipboardEvent', TestClipboardEvent);
  vi.stubGlobal('electronAPI', {
    embedImageBytes: embedImageBytesMock,
    pickAndEmbedImage: pickAndEmbedImageMock,
  });
});

afterEach(() => {
  editors.splice(0).forEach(editor => editor.destroy());
  vi.unstubAllGlobals();
});

describe('HTML 粘贴图片业务规则', () => {
  it('网页远程图片不留空图片块，转为可点击链接（有说明文字优先用说明文字）', () => {
    const editor = createTestEditor();
    dispatchHtmlPaste(
      editor,
      '<img src="https://example.com/photo.png" alt="示例图片"><img src="https://example.com/raw.png"><img src="//cdn.example.com/proto.png" alt="协议相对">',
    );

    expect(collectNodes(editor.state.doc, 'imageBlock')).toHaveLength(0);
    expect(collectLinks(editor.state.doc)).toEqual([
      { text: '示例图片', href: 'https://example.com/photo.png' },
      { text: 'https://example.com/raw.png', href: 'https://example.com/raw.png' },
      { text: '协议相对', href: 'https://cdn.example.com/proto.png' },
    ]);
  });

  it('figure 里的远程图片结合 figcaption 转为链接，不留空图片块也不丢失说明', () => {
    const editor1 = createTestEditor();
    dispatchHtmlPaste(
      editor1,
      '<figure><img src="https://example.com/fig.png"><figcaption>图 1：系统架构</figcaption></figure>',
    );
    expect(collectNodes(editor1.state.doc, 'imageBlock')).toHaveLength(0);
    expect(collectLinks(editor1.state.doc)).toEqual([
      { text: '图 1：系统架构', href: 'https://example.com/fig.png' },
    ]);
    expect(editor1.state.doc.textContent).toBe('图 1：系统架构');

    const editor2 = createTestEditor();
    dispatchHtmlPaste(
      editor2,
      '<figure><img src="https://example.com/fig.png" alt="架构简图"><figcaption>图 1：系统架构</figcaption></figure>',
    );
    expect(collectNodes(editor2.state.doc, 'imageBlock')).toHaveLength(0);
    expect(collectLinks(editor2.state.doc)).toEqual([
      { text: '架构简图', href: 'https://example.com/fig.png' },
    ]);
    expect(editor2.state.doc.textContent).toContain('图 1：系统架构');
  });

  it('a 标签包着的远程图片保留外层链接，外层无效链接则退回图片链接，不留空图片块', () => {
    const editor = createTestEditor();
    dispatchHtmlPaste(
      editor,
      '<p><a href="https://example.com/article"><img src="https://example.com/banner.png" alt="文章封面"></a></p>'
        + '<p><a href="https://example.com/raw-link"><img src="https://example.com/banner2.png"></a></p>'
        + '<p><a href="https://example.com/with-text">阅读原文<img src="https://example.com/arrow.png"></a></p>'
        + '<p><a href="javascript:void(0)"><img src="https://example.com/big.png" alt="大图"></a></p>',
    );

    expect(collectNodes(editor.state.doc, 'imageBlock')).toHaveLength(0);
    expect(collectLinks(editor.state.doc)).toEqual([
      { text: '文章封面', href: 'https://example.com/article' },
      { text: 'https://example.com/raw-link', href: 'https://example.com/raw-link' },
      { text: '阅读原文', href: 'https://example.com/with-text' },
      { text: '大图', href: 'https://example.com/big.png' },
    ]);
  });

  it('段落里图文混排：远程图留行内链接，有效 data: 图独立成受管图片块且前后文字不丢失', async () => {
    const editor = createTestEditor();
    dispatchHtmlPaste(
      editor,
      '<p>前半段<img src="https://example.com/inline.png" alt="内联图">后半段</p>',
    );

    expect(collectNodes(editor.state.doc, 'imageBlock')).toHaveLength(0);
    expect(collectNodes(editor.state.doc, 'baseBlock')).toHaveLength(1);
    expect(editor.state.doc.textContent).toBe('前半段内联图后半段');
    expect(collectLinks(editor.state.doc)).toEqual([
      { text: '内联图', href: 'https://example.com/inline.png' },
    ]);

    const editor2 = createTestEditor();
    dispatchHtmlPaste(
      editor2,
      `<p>前面文字<img src="${TINY_PNG_DATA_URL}" alt="内联PNG">后面文字</p>`,
    );
    await vi.waitFor(() => {
      expect(embedImageBytesMock).toHaveBeenCalledTimes(1);
      expect(collectNodes(editor2.state.doc, 'imageBlock')).toHaveLength(1);
    });
    const blockTypes: string[] = [];
    editor2.state.doc.forEach(rb => {
      if (rb.firstChild) blockTypes.push(rb.firstChild.type.name);
    });
    expect(blockTypes).toEqual(['baseBlock', 'imageBlock', 'baseBlock']);
    expect(editor2.state.doc.textContent).toContain('前面文字');
    expect(editor2.state.doc.textContent).toContain('后面文字');
    expect(collectNodes(editor2.state.doc, 'imageBlock')[0]?.attrs.src).toBe(
      'media://load/doc-image/embedded-test-png',
    );
  });

  it('div 或 picture 包着的远程图片不会被静默丢掉', () => {
    const editor = createTestEditor();
    dispatchHtmlPaste(
      editor,
      '<div><img src="https://example.com/div-img.png" alt="div内图"></div>'
        + '<picture><source srcset="https://example.com/pic.webp" type="image/webp"><img src="https://example.com/pic.png" alt="画册图"></picture>',
    );

    expect(collectNodes(editor.state.doc, 'imageBlock')).toHaveLength(0);
    expect(collectLinks(editor.state.doc)).toEqual([
      { text: 'div内图', href: 'https://example.com/div-img.png' },
      { text: '画册图', href: 'https://example.com/pic.png' },
    ]);
  });

  it('有效的 data: 图片通过现有 embedImageBytes 嵌入为受管图片块，并保留 figure 题注', async () => {
    const editor = createTestEditor();
    dispatchHtmlPaste(
      editor,
      `<figure><img src="${TINY_PNG_DATA_URL}" alt="内联PNG" width="120" height="80"><figcaption>图 2：内嵌数据图</figcaption></figure>`,
    );

    await vi.waitFor(() => {
      expect(embedImageBytesMock).toHaveBeenCalledTimes(1);
      expect(collectNodes(editor.state.doc, 'imageBlock')).toHaveLength(1);
    });

    const [imageNode] = collectNodes(editor.state.doc, 'imageBlock');
    expect(imageNode?.attrs.src).toBe('media://load/doc-image/embedded-test-png');
    expect(imageNode?.attrs.alt).toBe('内联PNG');
    expect(imageNode?.attrs.caption).toBe('图 2：内嵌数据图');
    expect(imageNode?.attrs.width).toBe(120);
    expect(imageNode?.attrs.height).toBe(80);
  });

  it('无效的 data: 地址或嵌入失败时不留空图片块，也不泄露 base64', async () => {
    const editor1 = createTestEditor();
    dispatchHtmlPaste(editor1, '<img src="data:image/png;base64,!!!invalid!!!" alt="损坏的图">');
    expect(collectNodes(editor1.state.doc, 'imageBlock')).toHaveLength(0);
    expect(editor1.state.doc.textContent).toBe('损坏的图');

    embedImageBytesMock.mockResolvedValueOnce({ success: false, error: 'disk full' });
    const editor2 = createTestEditor();
    dispatchHtmlPaste(editor2, `<img src="${TINY_PNG_DATA_URL}" alt="保存失败的图">`);
    await vi.waitFor(() => {
      expect(embedImageBytesMock).toHaveBeenCalledTimes(1);
      expect(editor2.state.doc.textContent).toBe('保存失败的图');
    });
    expect(collectNodes(editor2.state.doc, 'imageBlock')).toHaveLength(0);
  });

  it('图片写入期间用户继续打字，图文仍粘到当前光标处；期间换了文档则不粘', async () => {
    const pasteWhileEmbedding = async (during: (editor: Editor) => void) => {
      let finishEmbedding: (result: unknown) => void = () => {};
      embedImageBytesMock.mockReset().mockReturnValueOnce(new Promise(resolve => { finishEmbedding = resolve; }));
      const editor = createTestEditor();
      dispatchHtmlPaste(editor, `<p>粘贴的正文</p><img src="${TINY_PNG_DATA_URL}" alt="图">`);
      await vi.waitFor(() => expect(embedImageBytesMock).toHaveBeenCalledTimes(1));
      during(editor);
      finishEmbedding({ success: true, locator: 'media://load/doc-image/embedded-test-png' });
      return editor;
    };

    const typing = await pasteWhileEmbedding(editor => editor.commands.insertContent('刚打的字'));
    await vi.waitFor(() => expect(collectNodes(typing.state.doc, 'imageBlock')).toHaveLength(1));
    expect(typing.state.doc.textContent).toBe('刚打的字粘贴的正文');

    const switched = await pasteWhileEmbedding(() => { activeDocument.currentFilePath = 'another-doc'; });
    await new Promise(resolve => { setTimeout(resolve, 20); });
    expect(switched.state.doc.textContent).toBe('');
  });

  it('没有 src 或空 src 的图片不留空图片块：有说明留文字，无说明静默清理', () => {
    const editor = createTestEditor();
    dispatchHtmlPaste(editor, '<p>开始<img alt="缺地址说明"><img src="">结束</p>');

    expect(collectNodes(editor.state.doc, 'imageBlock')).toHaveLength(0);
    expect(editor.state.doc.textContent).toBe('开始缺地址说明结束');
  });

  it('Word 或网页复制来的本地 file:// 图片不留空图片块，留下说明文字或解码后的文件名', () => {
    const editor = createTestEditor();
    dispatchHtmlPaste(
      editor,
      '<p><img src="file:///Users/test/photo.png" alt="本地图"> 与 <img src="file:///Users/test/%E7%A4%BA%E4%BE%8B.png"></p>',
    );

    expect(collectNodes(editor.state.doc, 'imageBlock')).toHaveLength(0);
    expect(collectLinks(editor.state.doc)).toHaveLength(0);
    expect(editor.state.doc.textContent).toBe('本地图 与 示例.png');
  });

  it('表格单元格内的图片不破坏表格结构：远程图转链接，data 图退回说明文字', () => {
    const editor = createTestEditor();
    dispatchHtmlPaste(
      editor,
      `<table><tr><td><img src="https://example.com/cell.png" alt="表内远端图"></td><td><img src="${TINY_PNG_DATA_URL}" alt="表内数据图"></td></tr></table>`,
    );

    expect(embedImageBytesMock).not.toHaveBeenCalled();
    expect(collectNodes(editor.state.doc, 'imageBlock')).toHaveLength(0);
    expect(collectNodes(editor.state.doc, 'table')).toHaveLength(1);
    expect(collectLinks(editor.state.doc)).toEqual([
      { text: '表内远端图', href: 'https://example.com/cell.png' },
    ]);
    expect(editor.state.doc.textContent).toContain('表内数据图');
  });

  it('受管 media://load/doc-image 的直接 img 标签也能完整解析 src 与属性', () => {
    const editor = createTestEditor();
    dispatchHtmlPaste(
      editor,
      '<img src="media://load/doc-image/abc123" alt="受管图" title="图标题" width="320" height="180">',
    );

    const images = collectNodes(editor.state.doc, 'imageBlock');
    expect(images).toHaveLength(1);
    expect(images[0]?.attrs).toMatchObject({
      src: 'media://load/doc-image/abc123',
      alt: '受管图',
      title: '图标题',
      width: 320,
      height: 180,
    });
  });

  it('浏览器“复制图片”同时带图片文件和裸 img HTML 时，优先嵌入剪贴板里的真实图片字节', async () => {
    const editor = createTestEditor();
    // Tiptap 3 的 onCreate（初始化 PasteRegistry 与注册 ImagePasteHandler）在下一宏任务触发。
    await vi.waitFor(() => {
      expect(editor.storage).toHaveProperty('pasteRegistry');
    });
    const rawBytes = new Uint8Array([137, 80, 78, 71]);
    const imageFile = new File([rawBytes], 'copied.png', { type: 'image/png' });
    // jsdom 的 File 未实现 Blob.prototype.arrayBuffer，测试里补齐浏览器标准方法。
    Object.defineProperty(imageFile, 'arrayBuffer', { value: async () => rawBytes.buffer });
    dispatchHtmlPaste(
      editor,
      '<meta charset="utf-8"><img src="https://example.com/photo.png" alt="网页图">',
      { files: [imageFile] },
    );

    await vi.waitFor(() => {
      expect(embedImageBytesMock).toHaveBeenCalledTimes(1);
      expect(collectNodes(editor.state.doc, 'imageBlock')).toHaveLength(1);
    });
    expect(collectNodes(editor.state.doc, 'imageBlock')[0]?.attrs.src).toBe(
      'media://load/doc-image/embedded-test-png',
    );
  });

  it('剪贴板同时带图片文件和表格 HTML（如 Excel 复制）时，仍走表格粘贴而不误插图片', async () => {
    const editor = createTestEditor();
    await vi.waitFor(() => {
      expect(editor.storage).toHaveProperty('pasteRegistry');
    });
    const rawBytes = new Uint8Array([137, 80, 78, 71]);
    const imageFile = new File([rawBytes], 'sheet.png', { type: 'image/png' });
    Object.defineProperty(imageFile, 'arrayBuffer', { value: async () => rawBytes.buffer });
    dispatchHtmlPaste(
      editor,
      '<table><tr><td>A1</td><td>B1</td></tr></table>',
      { files: [imageFile] },
    );

    expect(embedImageBytesMock).not.toHaveBeenCalled();
    expect(collectNodes(editor.state.doc, 'imageBlock')).toHaveLength(0);
    expect(collectNodes(editor.state.doc, 'table')).toHaveLength(1);
  });
});

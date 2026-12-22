// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JsonValueSchema } from '@app/schemas';
import { createMarkdownDocumentExtensions } from '@linnya/markdown-document-core';
import { createEmbeddedMarkdownEditor, parseEmbeddedMarkdown, serializeEmbeddedMarkdown } from '..';
import { createEmbeddedMarkdownInsertion } from '../orchestration/createEmbeddedMarkdownInsertion';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

function mount(content: string) {
  const element = document.createElement('div');
  document.body.append(element);
  const onUpdate = vi.fn(), onBlur = vi.fn();
  const handle = createEmbeddedMarkdownEditor({ element, label: '正文', content: parseEmbeddedMarkdown(content), onUpdate, onBlur });
  cleanups.push(() => { handle.destroy(); element.remove(); });
  return { handle, element, onUpdate, onBlur };
}

describe('embedded Markdown surface', () => {
  it('独立表面共用真实 Markdown schema，替换不会互相污染或触发保存', () => {
    const first = mount('## 标题\n\n正文 **重点**');
    const second = mount('另一个文档');
    first.handle.replaceContent(parseEmbeddedMarkdown('替换后的 *正文*'));
    expect(first.handle.readMarkdown()).toContain('*正文*');
    expect(second.handle.readMarkdown()).toContain('另一个文档');
    expect(first.onUpdate).not.toHaveBeenCalled();
    expect(serializeEmbeddedMarkdown(first.handle.readContent())).toBe(first.handle.readMarkdown());
    // 根节点即正文容器，首尾边距等只读呈现规则同样作用于编辑态。
    expect(first.element.querySelector('.ProseMirror')?.classList.contains('markdown-document-content')).toBe(true);
  });

  it('未知节点和非法文档拒绝替换并保留当前正文', () => {
    const { handle } = mount('已保存');
    expect(() => handle.replaceContent({ type: 'doc', content: [{ type: 'unknownNode' }] })).toThrow();
    expect(handle.readMarkdown()).toBe('已保存');
    expect(() => handle.replaceContent({ type: 'doc', content: [{ type: 'paragraph', attrs: { unsupported: true } }] })).toThrow('未知属性');
    expect(() => handle.replaceContent({ type: 'text', text: '不是文档' })).toThrow();
    expect(handle.readMarkdown()).toBe('已保存');
  });

  it('异步插入锚点跨后续输入映射，替换正文后不能误插到下一张卡', () => {
    const { handle } = mount('原文');
    const insertion = handle.captureInsertion();
    expect(insertion.insert({ type: 'image', attrs: { src: 'asset:one', assetId: 'one', alt: '图片' } })).toBe(true);
    expect(handle.readContent()).toMatchObject({ content: expect.arrayContaining([expect.objectContaining({ type: 'image', attrs: expect.objectContaining({ assetId: 'one' }) })]) });
    const stale = handle.captureInsertion();
    handle.replaceContent(parseEmbeddedMarkdown('下一张卡'));
    expect(stale.insert({ type: 'image', attrs: { src: 'asset:two', assetId: 'two' } })).toBe(false);
    expect(handle.readMarkdown()).toBe('下一张卡');
  });

  it('只读与重新编辑使用同一正文，不需要 Workspace 保存会话', () => {
    const { handle, element, onUpdate } = mount('- 第一项\n- 第二项');
    const insertion = handle.captureInsertion();
    handle.setEditable(false);
    expect(element.querySelector('[contenteditable="false"]')).not.toBeNull();
    expect(insertion.insert({ type: 'paragraph' })).toBe(false);
    expect(() => handle.insertContent({ type: 'paragraph' })).toThrow('只读');
    expect(() => handle.captureInsertion()).toThrow('只读');
    handle.setEditable(true);
    expect(element.querySelector('[contenteditable="true"]')).not.toBeNull();
    expect(handle.readMarkdown()).toContain('第一项');
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('焦点移入表面内的标签控件不结束编辑，从该控件移到外部才通知保存', () => {
    const { handle, element, onUpdate, onBlur } = mount('保留当前草稿');
    const editable = element.querySelector('[contenteditable="true"]');
    if (!(editable instanceof HTMLElement)) throw new Error('Editor DOM is missing');
    const internal = document.createElement('button'), external = document.createElement('button');
    element.append(internal); document.body.append(external); cleanups.push(() => external.remove());
    editable.focus(); internal.focus();
    expect(onBlur).not.toHaveBeenCalled(); expect(onUpdate).not.toHaveBeenCalled();
    expect(handle.readMarkdown()).toBe('保留当前草稿');
    external.focus(); expect(onBlur).toHaveBeenCalledOnce();
    internal.focus(); handle.destroy(); external.focus();
    expect(onBlur).toHaveBeenCalledOnce();
  });

  it('带落点坐标的插入锚点按坐标定位，不覆盖当前选区并随后续输入映射', () => {
    const element = document.createElement('div');
    document.body.append(element);
    const prevElementFromPoint = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => null });
    cleanups.push(() => {
      if (prevElementFromPoint) Object.defineProperty(document, 'elementFromPoint', prevElementFromPoint);
      else Reflect.deleteProperty(document, 'elementFromPoint');
    });
    const editor = new Editor({
      element,
      extensions: createMarkdownDocumentExtensions(),
    });
    editor.commands.setContent(
      editor.schema.nodeFromJSON(parseEmbeddedMarkdown('第一段\n\n第二段')).toJSON(),
      { emitUpdate: false, errorOnInvalidContent: true }
    );
    cleanups.push(() => { editor.destroy(); element.remove(); });
    // 先把选区选中整个“第一段”，确保按坐标拖入不会误删选区文字。
    editor.commands.setTextSelection({ from: 1, to: 4 });
    const posAtCoords = vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({ pos: 9, inside: 5, affinity: 0 });
    const release = vi.fn();
    const insertion = createEmbeddedMarkdownInsertion(editor, release, { clientX: 80, clientY: 60 });
    expect(posAtCoords).toHaveBeenCalledWith({ left: 80, top: 60 });
    // 异步准备图片期间在第一段前面输入新字，落点坐标对应的文档位置应随事务后移。
    editor.commands.insertContentAt(1, '前缀');
    expect(
      insertion.insert({
        type: 'doc',
        content: [{ type: 'image', attrs: { src: 'asset:drop-1', assetId: 'drop-1', alt: '拖入图', title: null } }],
      })
    ).toBe(true);
    expect(release).toHaveBeenCalledOnce();
    const markdown = serializeEmbeddedMarkdown(JsonValueSchema.parse(editor.getJSON()));
    expect(markdown).toContain('前缀第一段');
    expect(markdown).toContain('第二段');
    expect(markdown).toContain('![拖入图](asset:drop-1)');
    expect(markdown.indexOf('第二段')).toBeLessThan(markdown.indexOf('![拖入图](asset:drop-1)'));
  });

  it('拖放到正文下方空白或左右内边距时按卡片位置落点，无布局时回退当前选区', () => {
    const { handle, element } = mount('第一段\n\n第二段');
    const prosemirror = element.querySelector('.ProseMirror');
    if (!(prosemirror instanceof HTMLElement)) throw new Error('ProseMirror DOM is missing');
    vi.spyOn(prosemirror, 'getBoundingClientRect').mockReturnValue({
      left: 20, top: 20, right: 220, bottom: 80, width: 200, height: 60, x: 20, y: 20, toJSON: () => ({}),
    });
    const belowInsertion = handle.captureInsertion({ clientX: 100, clientY: 160 });
    expect(
      belowInsertion.insert({
        type: 'doc',
        content: [{ type: 'image', attrs: { src: 'asset:bottom', assetId: 'bottom', alt: '末尾', title: null } }],
      })
    ).toBe(true);
    expect(handle.readMarkdown().trimEnd().endsWith('![末尾](asset:bottom)')).toBe(true);

    const aboveInsertion = handle.captureInsertion({ clientX: 100, clientY: 4 });
    expect(
      aboveInsertion.insert({
        type: 'doc',
        content: [{ type: 'image', attrs: { src: 'asset:top', assetId: 'top', alt: '开头', title: null } }],
      })
    ).toBe(true);
    expect(handle.readMarkdown().startsWith('![开头](asset:top)')).toBe(true);

    // 无布局（jsdom 默认全 0 rect）且 posAtCoords 返回 null 时，回退选区书签仍可正常插入。
    vi.spyOn(prosemirror, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}),
    });
    const fallbackInsertion = handle.captureInsertion({ clientX: 50, clientY: 50 });
    expect(
      fallbackInsertion.insert({
        type: 'doc',
        content: [{ type: 'image', attrs: { src: 'asset:fallback', assetId: 'fallback', alt: '回退', title: null } }],
      })
    ).toBe(true);
    expect(handle.readMarkdown()).toContain('![回退](asset:fallback)');
  });
});

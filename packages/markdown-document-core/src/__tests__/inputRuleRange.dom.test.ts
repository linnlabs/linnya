// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createMarkdownDocumentExtensions } from '../index';

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

function simulateTextInput(instance: Editor, text: string): void {
  const { from, to } = instance.state.selection;
  let handled = false;
  instance.view.someProp('handleTextInput', handler => {
    if (handler(instance.view, from, to, text, () => instance.state.tr.insertText(text, from, to))) {
      handled = true;
      return true;
    }
    return false;
  });
  if (!handled) {
    instance.view.dispatch(instance.state.tr.insertText(text, from, to));
  }
}

function createEditor(content = '<p></p>'): Editor {
  const host = document.createElement('div');
  document.body.appendChild(host);
  editor = new Editor({
    element: host,
    extensions: createMarkdownDocumentExtensions(),
    content,
  });
  return editor;
}

describe('markInputRule multi-character insertion guard', () => {
  it('does not throw or corrupt trailing text when inserting multi-char text ending in mark syntax', () => {
    const samples = [
      '前文 **粗体**',
      '前文 __粗体__',
      '前文 *斜体*',
      '前文 _斜体_',
      '前文 ~~删除~~',
      '前文 `代码`',
      '前文 ==高亮==',
      '**粗体**',
      '*斜体*',
      '~~删除~~',
      '`代码`',
      '==高亮==',
    ];

    for (const sample of samples) {
      const emptyInstance = createEditor('<p></p>');
      emptyInstance.commands.setTextSelection(1);
      expect(() => simulateTextInput(emptyInstance, sample)).not.toThrow();
      expect(emptyInstance.state.doc.textContent).toBe(sample);
      emptyInstance.destroy();
      editor = null;

      const existing = '这是后面原本就存在的很长一段文字内容';
      const prefixedInstance = createEditor(`<p>${existing}</p>`);
      prefixedInstance.commands.setTextSelection(1);
      expect(() => simulateTextInput(prefixedInstance, sample)).not.toThrow();
      expect(prefixedInstance.state.doc.textContent).toBe(`${sample}${existing}`);
      prefixedInstance.destroy();
      editor = null;
    }
  });

  it('does not corrupt text when completing mark syntax across a multi-char insert or replacing a selection', () => {
    const partial = createEditor('<p>**粗</p>');
    partial.commands.setTextSelection(partial.state.doc.content.size - 1);
    expect(() => simulateTextInput(partial, '体**')).not.toThrow();
    expect(partial.state.doc.textContent).toBe('**粗体**');
    partial.destroy();
    editor = null;

    const replacing = createEditor('<p>ABCDEF</p>');
    replacing.commands.setTextSelection({ from: 1, to: 7 });
    expect(() => simulateTextInput(replacing, '**X**')).not.toThrow();
    expect(replacing.state.doc.textContent).toBe('**X**');
  });

  it('still applies upstream mark input rules when typing character by character', () => {
    const cases: ReadonlyArray<{ readonly input: string; readonly expectedText: string; readonly mark: string }> = [
      { input: '**粗体**', expectedText: '粗体', mark: 'bold' },
      { input: '__下划线粗体__', expectedText: '下划线粗体', mark: 'bold' },
      { input: '*斜体*', expectedText: '斜体', mark: 'italic' },
      { input: '_下划线斜体_', expectedText: '下划线斜体', mark: 'italic' },
      { input: '~~删除~~', expectedText: '删除', mark: 'strike' },
      { input: '`代码`', expectedText: '代码', mark: 'code' },
      { input: '==高亮==', expectedText: '高亮', mark: 'highlight' },
    ];

    for (const testCase of cases) {
      const instance = createEditor('<p></p>');
      instance.commands.setTextSelection(1);
      for (const ch of testCase.input) {
        simulateTextInput(instance, ch);
      }
      expect(instance.state.doc.textContent).toBe(testCase.expectedText);
      const appliedMarks: string[] = [];
      instance.state.doc.descendants(node => {
        if (node.isText && node.text === testCase.expectedText) {
          appliedMarks.push(...node.marks.map(mark => mark.type.name));
        }
      });
      expect(appliedMarks).toContain(testCase.mark);
      instance.destroy();
      editor = null;
    }
  });
});

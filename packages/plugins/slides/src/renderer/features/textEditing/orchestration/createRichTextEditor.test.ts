// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import type { TextEditingTarget } from '../definitions/textEditingTypes';
import { createRichTextEditor } from './createRichTextEditor';

const target: TextEditingTarget = {
  elementId: 'title', targetKind: 'text', authoringRef: { slideKey: 'page', editKey: 'title' },
  content: '中', origin: { x: 1, y: 1 }, width: 3, height: 1, rotation: 0,
  padding: { top: 0, right: 0, bottom: 0, left: 0 }, verticalOffset: 0,
  fontFamily: 'Arial', fontSizePt: 18, appliedFontScale: 1, fontWeight: 'normal', fontStyle: 'normal',
  color: '#000000', textAlign: 'left', lineHeight: 1.2, opacity: 1,
};

function beginComposition() {
  const element = document.createElement('div');
  document.body.append(element);
  const handoff: TextEditingTarget['content'][] = [];
  const editor = createRichTextEditor({
    element, target: () => target, content: target.content, label: '标题',
    compositionStart: () => handoff.push('start'),
    update: content => handoff.push(content),
    compositionEnd: () => handoff.push('end'),
    selection: vi.fn(), escape: vi.fn(), commit: vi.fn(),
  });
  // jsdom 没有光标几何，只接管滚动；正文仍走真实的 DOM observer 和编辑事务。
  editor.view.setProps({ handleScrollToSelection: () => true });
  const { dom } = editor.view;
  dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  return { editor, dom, handoff };
}

afterEach(() => { document.body.replaceChildren(); });

it('失焦交接前，先让 ProseMirror 接纳组字结束同一轮的最后一个字', async () => {
  const { editor, dom, handoff } = beginComposition();
  try {
    const text = dom.querySelector('div')?.firstChild;
    if (!(text instanceof Text)) throw new Error('未找到标题正文');
    text.data = '中文';
    dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '文' }));
    await nextTick();
    expect(handoff).toEqual(['start', '中文', 'end']);
  } finally {
    editor.destroy();
  }
});

it('取消输入法组字没有正文事务也能结束会话', async () => {
  const { editor, dom, handoff } = beginComposition();
  try {
    dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    await nextTick();
    expect(handoff).toEqual(['start', 'end']);
  } finally {
    editor.destroy();
  }
});

it('销毁编辑器后不把上一次组字的结束通知交给新会话', async () => {
  const { editor, dom, handoff } = beginComposition();
  dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
  editor.destroy();
  await nextTick();
  expect(handoff).toEqual(['start']);
});

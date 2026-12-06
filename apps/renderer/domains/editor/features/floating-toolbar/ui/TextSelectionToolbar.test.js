// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { createPinia } from 'pinia';
import { afterEach, expect, it } from 'vitest';
import { createApp, h, nextTick, shallowRef } from 'vue';
import { FloatingToolbar } from '@linnya/renderer-ui';
import InlineLatexNode from '../../../blocks/LatexBlock/InlineLatexNode';
import InlineCodeMark from '../../../marks/InlineCode';
import LinkMark from '../../../marks/Link';
import TextColorMark from '../../../marks/TextColor';
import TextHighlightMark from '../../../marks/TextHighlight';
import TextSelectionToolbar from './TextSelectionToolbar.vue';

let dispose;
afterEach(() => dispose?.());

it('生产颜色工具条保存真实文字选区，应用颜色与高亮，Escape 从色板返回触发器，切换文稿后跟随新文稿', async () => {
  const host = document.createElement('div');
  const editorHost = document.createElement('div');
  document.body.append(host, editorHost);
  const editor = new Editor({
    element: editorHost,
    extensions: [StarterKit, TextColorMark, TextHighlightMark],
    content: '<p>Hello world</p>',
    editorProps: { handleScrollToSelection: () => true },
  });
  editor.commands.setTextSelection({ from: 1, to: 6 });
  const currentEditor = shallowRef(editor);
  let nextEditor;
  const app = createApp({ render: () => h(FloatingToolbar, {
    show: true, position: { top: 0, left: 0 }, onMousedown: (event) => event.preventDefault(),
  }, { default: () => h(TextSelectionToolbar, { editor: currentEditor.value }) }) });
  app.use(createPinia()); app.mount(host);
  dispose = () => { app.unmount(); editor.destroy(); nextEditor?.destroy(); host.remove(); editorHost.remove(); };
  const text = host.querySelector('button[aria-label="文字颜色"]');
  const highlight = host.querySelector('button[aria-label="文字高亮"]');
  if (!(text instanceof HTMLButtonElement) || !(highlight instanceof HTMLButtonElement)) throw new Error('Missing color triggers');
  expect(text.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).toBe(false);
  text.click(); await nextTick();
  // 色板随菜单移到 body，不在浮条里。
  const color = document.querySelector('.text-color-cell');
  if (!(color instanceof HTMLButtonElement)) throw new Error('Missing text palette');
  color.click(); await nextTick();
  expect(editor.getAttributes('textColor').color).toBe('red_text');
  expect(editor.state.selection.from).toBe(1); expect(editor.state.selection.to).toBe(6);
  expect(text.getAttribute('aria-expanded')).toBe('false');
  highlight.click(); await nextTick();
  const highlightCell = document.querySelector('.highlight-color-cell');
  if (!(highlightCell instanceof HTMLButtonElement)) throw new Error('Missing highlight palette');
  highlightCell.click(); await nextTick();
  expect(editor.getAttributes('textHighlight').color).toBe('red_text');
  text.click(); await nextTick();
  const palette = document.querySelector('.inline-color-picker');
  if (!(palette instanceof HTMLElement)) throw new Error('Missing reopened palette');
  palette.focus();
  palette.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await nextTick(); await nextTick();
  expect(text.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(text);
  expect(editor.getAttributes('textColor').color).toBe('red_text');
  nextEditor = new Editor({ extensions: [StarterKit, TextColorMark, TextHighlightMark], content: '<p>Next document</p>' });
  nextEditor.commands.setTextSelection({ from: 1, to: 5 });
  currentEditor.value = nextEditor; await nextTick();
  text.click(); await nextTick();
  editor.commands.setTextSelection({ from: 7, to: 12 }); await nextTick();
  expect(text.getAttribute('aria-expanded')).toBe('true');
  const nextColor = document.querySelector('.text-color-cell');
  if (!(nextColor instanceof HTMLButtonElement)) throw new Error('Missing palette for next document');
  nextColor.click(); await nextTick();
  expect(nextEditor.getAttributes('textColor').color).toBe('red_text');
  expect(editor.state.doc.textBetween(7, 12)).toBe('world');

});

it('支持行内代码、链接增删、转为行内公式与清除格式', async () => {
  const host = document.createElement('div');
  const editorHost = document.createElement('div');
  document.body.append(host, editorHost);
  const editor = new Editor({
    element: editorHost,
    extensions: [StarterKit.configure({ link: false, code: false }), TextColorMark, TextHighlightMark, InlineCodeMark, LinkMark, InlineLatexNode],
    content: '<p>alpha beta gamma</p>',
    editorProps: { handleScrollToSelection: () => true },
  });
  editor.commands.setTextSelection({ from: 1, to: 6 }); // "alpha"
  const app = createApp({
    render: () => h(FloatingToolbar, {
      show: true, position: { top: 0, left: 0 }, onMousedown: (event) => event.preventDefault(),
    }, { default: () => h(TextSelectionToolbar, { editor }) }),
  });
  app.use(createPinia());
  app.mount(host);
  dispose = () => { app.unmount(); editor.destroy(); host.remove(); editorHost.remove(); };

  const codeBtn = host.querySelector('button[aria-label="行内代码"]');
  if (!(codeBtn instanceof HTMLButtonElement)) throw new Error('Missing inline code button');
  codeBtn.click();
  await nextTick();
  expect(editor.isActive('code')).toBe(true);
  // Tiptap code mark 默认 excludes: "_"，取消后再测链接与复合格式
  codeBtn.click();
  await nextTick();
  expect(editor.isActive('code')).toBe(false);

  const linkBtn = host.querySelector('button[aria-label="链接"]');
  if (!(linkBtn instanceof HTMLButtonElement)) throw new Error('Missing link button');
  linkBtn.click();
  await nextTick();
  const linkInput = document.querySelector('.text-selection-link-form input');
  if (!(linkInput instanceof HTMLInputElement)) throw new Error('Missing link input');
  // 链接面板打开后焦点直接在输入框里。
  await nextTick();
  expect(document.activeElement).toBe(linkInput);
  linkInput.value = 'linnya.com';
  linkInput.dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
  const submitBtn = document.querySelector('.text-selection-link-form .linnya-ui-button');
  if (!(submitBtn instanceof HTMLButtonElement)) throw new Error('Missing link submit button');
  submitBtn.click();
  await nextTick();
  expect(editor.isActive('link')).toBe(true);
  expect(editor.getAttributes('link').href).toBe('https://linnya.com');

  const moreBtn = host.querySelector('button[aria-label="更多格式"]');
  if (!(moreBtn instanceof HTMLButtonElement)) throw new Error('Missing more button');
  moreBtn.click();
  await nextTick();
  const clearBtn = Array.from(document.querySelectorAll('.linnya-toolbar-menu-button__layer .select-option'))
    .find((el) => el.textContent?.includes('清除格式'));
  if (!(clearBtn instanceof HTMLButtonElement)) throw new Error('Missing clear format option');
  clearBtn.click();
  await nextTick();
  expect(editor.isActive('code')).toBe(false);
  expect(editor.isActive('link')).toBe(false);

  editor.commands.setTextSelection({ from: 7, to: 11 }); // "beta"
  await nextTick();
  moreBtn.click();
  await nextTick();
  const mathBtn = Array.from(document.querySelectorAll('.linnya-toolbar-menu-button__layer .select-option'))
    .find((el) => el.textContent?.includes('转为行内公式'));
  if (!(mathBtn instanceof HTMLButtonElement)) throw new Error('Missing inline math option');
  mathBtn.click();
  await nextTick();
  let foundMath = '';
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'inlineLatex') foundMath = node.attrs.latexSource;
  });
  expect(foundMath).toBe('beta');
});

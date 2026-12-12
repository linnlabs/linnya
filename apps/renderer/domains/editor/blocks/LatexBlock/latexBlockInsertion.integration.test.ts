// @vitest-environment jsdom
import { redoDepth, undoDepth } from '@tiptap/pm/history';
import { Editor, EditorContent } from '@tiptap/vue-3';
import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick, ref } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';

vi.hoisted(() => Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} }));
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: {} }));
vi.mock('@/shared/services/markdownService', () => ({ parseMarkdown: vi.fn(), parseMarkdownToBlocksByStreaming: vi.fn() }));

import { getAllExtensions } from '../../core/extensionRegistry';
import { createSlashMenuItems } from '../../features/SlashMenu/definitions/slashMenuItems';
import LatexInputPanel from './ui/LatexInputPanel.vue';

const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function mountEditor() {
  vi.useFakeTimers();
  const pinia = createPinia();
  setActivePinia(pinia);
  const editor = new Editor({
    extensions: getAllExtensions({ layoutManagerInstance: ref(null), findReplaceStore: null }),
    content: { type: 'doc', content: [
      { type: 'rootBlock', attrs: { id: 'root-one' }, content: [{ type: 'baseBlock', attrs: { id: 'one' } }] },
      { type: 'rootBlock', attrs: { id: 'root-two' }, content: [{ type: 'baseBlock', attrs: { id: 'two' } }] },
    ] },
    // jsdom 没有浏览器的 Range 几何信息，滚动交给真机验收。
    editorProps: { handleScrollToSelection: () => true },
  });
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({ render: () => h('div', [h(EditorContent, { editor }), h(LatexInputPanel)]) }).use(pinia);
  app.mount(host);
  cleanups.push(() => { app.unmount(); editor.destroy(); host.remove(); });
  await nextTick();

  const input = () => {
    const textarea = host.querySelector('textarea');
    if (!textarea) throw new Error('缺少公式输入框');
    return textarea;
  };
  const insert = async (trigger = '') => {
    const item = createSlashMenuItems(key => key).items.find(item => item.id === 'latexBlock');
    if (!item) throw new Error('缺少公式插入命令');
    const { from } = editor.state.selection;
    if (trigger) editor.commands.insertContent(trigger);
    await item.command({ editor, range: { from, to: from + trigger.length } });
    await vi.advanceTimersByTimeAsync(60);
    expect(document.activeElement).toBe(input());
  };
  const type = async (source: string) => {
    input().value = source;
    input().dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
  };
  const press = async (key: string) => {
    input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await vi.advanceTimersByTimeAsync(100);
  };
  return { editor, insert, type, press };
}

it('空段新建公式后按 Escape 不报错，原段、光标和上一次输入的撤销重做保持完整', async () => {
  const { editor, insert, press } = await mountEditor();
  const error = vi.spyOn(console, 'error');
  const initial = editor.state.doc;
  editor.commands.insertContent('上一次输入');
  editor.commands.setTextSelection(editor.state.doc.content.size - 2);
  const { doc, selection } = editor.state;
  await insert();
  // 在面板中停留超过历史分组窗口，取消也不能留下独立的一步。
  await vi.advanceTimersByTimeAsync(1000);
  await press('Escape');
  expect(error).not.toHaveBeenCalled();
  expect(editor.state.doc.eq(doc)).toBe(true);
  expect(editor.state.selection.eq(selection)).toBe(true);
  expect(editor.view.hasFocus()).toBe(true);
  expect(editor.view.dom.querySelector('.latex-block-view')).toBeNull();
  expect(undoDepth(editor.state)).toBe(1);
  expect(editor.commands.undo()).toBe(true);
  expect(editor.state.doc.eq(initial)).toBe(true);
  expect(editor.commands.redo()).toBe(true);
  expect(editor.state.doc.eq(doc)).toBe(true);
  expect(redoDepth(editor.state)).toBe(0);
});

it('段中取消公式预览保留原文和光标，之前可重做的编辑仍可重做', async () => {
  const { editor, insert, type, press } = await mountEditor();
  editor.commands.insertContent('左右');
  editor.commands.setTextSelection(3);
  const { doc, selection } = editor.state;
  await insert();
  await type('a^2');
  expect(editor.view.dom.querySelector('.katex')).not.toBeNull();
  expect(editor.state.doc.eq(doc)).toBe(true);
  await press('Escape');
  expect(editor.state.selection.eq(selection)).toBe(true);
  editor.commands.undo();
  await insert();
  await press('Escape');
  expect(editor.commands.redo()).toBe(true);
  expect(editor.state.doc.eq(doc)).toBe(true);
});

it('斜杠菜单消费触发词后退出空公式，回到触发位置且不写入占位节点', async () => {
  const { editor, insert, press } = await mountEditor();
  const { doc, selection } = editor.state;
  await insert('/latex');
  await press('Escape');
  expect(editor.state.doc.eq(doc)).toBe(true);
  expect(editor.state.selection.eq(selection)).toBe(true);
  expect(editor.view.hasFocus()).toBe(true);
});

it('确认插入只产生一步，再次编辑已有公式按 Escape 保留已提交源码', async () => {
  const { editor, insert, type, press } = await mountEditor();
  editor.commands.insertContent('替换前');
  const before = editor.state.doc;
  await insert();
  await type('x^2');
  await press('Enter');
  const formula = editor.state.doc;
  expect(formula.firstChild?.firstChild?.attrs.latexSource).toBe('x^2');
  editor.commands.setNodeSelection(1);
  const rendered = editor.view.dom.querySelector('.latex-rendered-content');
  if (!(rendered instanceof HTMLElement)) throw new Error('缺少公式预览');
  rendered.click();
  await vi.advanceTimersByTimeAsync(60);
  await type('y^2');
  await press('Escape');
  expect(editor.state.doc.eq(formula)).toBe(true);
  expect(editor.view.dom.querySelector('.katex')?.textContent).toContain('x');
  expect(editor.commands.undo()).toBe(true);
  expect(editor.state.doc.eq(before)).toBe(true);
  expect(editor.commands.redo()).toBe(true);
  expect(editor.state.doc.eq(formula)).toBe(true);
});

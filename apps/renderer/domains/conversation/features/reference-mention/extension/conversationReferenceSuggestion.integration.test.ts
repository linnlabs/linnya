// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { defineComponent, nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import type {
  ConversationMentionEntry,
  ConversationMentionMenuNode,
} from '../definitions/conversationReferenceSuggestion';
import {
  createConversationReferenceSuggestionExtension,
  type ConversationReferenceSuggestionSelectContext,
} from './ConversationReferenceSuggestionExtension';

type Items = ConversationMentionMenuNode[];

function item(label: string): ConversationMentionMenuNode {
  return {
    rowKind: 'item',
    item: {
      kind: 'document',
      key: label,
      reference: {
        key: label,
        provider: {
          pluginId: 'test',
          id: 'documents',
          query: async () => [],
          resolveReference: () => ({ kind: 'document', text: label, preview: label }),
        },
        candidate: { id: label, label, icon: defineComponent({ render: () => null }) },
      },
    },
  };
}

let editor: Editor;
let pending: Array<{ keyword: string; resolve: (items: Items) => void }>;
let isOpen: boolean;
const select = vi.fn((entry: ConversationMentionEntry, context: ConversationReferenceSuggestionSelectContext) => {
  context.editor.chain().focus().deleteRange(context.range).run();
});

const send = vi.fn();

function pressEnter(): void {
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  editor.view.someProp('handleKeyDown', handle => handle(editor.view, event));
}

async function answer(items: Items): Promise<void> {
  pending[pending.length - 1]?.resolve(items);
  await vi.waitFor(() => expect(document.querySelector('[role="listbox"], .conversation-reference-suggestion__empty')).not.toBeNull());
  await nextTick();
}

const labels = () => [...document.querySelectorAll('[role="option"]')].map(option => option.textContent?.trim());

beforeEach(() => {
  setActivePinia(createPinia());
  // 候选刷新后列表滚回高亮的第一项，jsdom 不实现滚动。
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  pending = [];
  isOpen = false;
  select.mockReset();
  send.mockReset();
  const element = document.createElement('div');
  document.body.append(element);
  editor = new Editor({
    element,
    extensions: [Document, Paragraph, Text, createConversationReferenceSuggestionExtension({
      canStart: () => true,
      query: keyword => new Promise<Items>(resolve => pending.push({ keyword, resolve })),
      select,
      onOpenChange: value => { isOpen = value; },
    })],
    // 与输入框同一条规则（useComposerEditor）：候选接管键盘时让给它，否则回车发送。
    editorProps: {
      handleKeyDown: (_view, event) => {
        if (isOpen || event.key !== 'Enter') return false;
        send();
        return true;
      },
    },
  });
  // jsdom 不排版，光标矩形由这里给出。
  vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ left: 0, right: 0, top: 0, bottom: 0 });
});
afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  editor.destroy();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('对话输入框的 @ 候选', () => {
  it('接着敲字时，新结果回来之前保持原来的候选，这时按回车不会选错也不会发送', async () => {
    editor.commands.insertContent('@');
    await answer([item('计划'), item('纪要')]);
    expect(labels()).toEqual(['计划', '纪要']);

    editor.commands.insertContent('纪');
    await nextTick();
    expect(pending[pending.length - 1]?.keyword).toBe('纪');
    expect(labels()).toEqual(['计划', '纪要']);
    pressEnter();
    expect(send).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();

    pending[pending.length - 1]?.resolve([item('纪要')]);
    await vi.waitFor(() => expect(labels()).toEqual(['纪要']));
    pressEnter();
    expect(select).toHaveBeenCalledWith(expect.objectContaining({ key: '纪要' }), expect.any(Object));
    expect(editor.getText()).toBe('');
    expect(isOpen).toBe(false);
  });

  it('没有匹配时回车照常发送：邮箱地址这类文字照常发送', async () => {
    editor.commands.insertContent('发给 a@b.com');
    await answer([]);
    expect(labels()).toEqual([]);
    pressEnter();
    expect(send).toHaveBeenCalledOnce();
    expect(editor.getText()).toBe('发给 a@b.com');
  });

  it('没有匹配时点别处也能关掉提示', async () => {
    editor.commands.insertContent('@没有这篇');
    await answer([]);
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(document.querySelector('.conversation-reference-suggestion__empty')).toBeNull();
    expect(editor.getText()).toBe('@没有这篇');
  });
});

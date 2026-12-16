// @vitest-environment jsdom

import { Editor, Node as TiptapNode } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Text from '@tiptap/extension-text';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useUIStore } from '../../../../../shared/stores/ui';
import { KeyboardListener } from '../../../extensions/keyboard/KeyboardListener';
import { DebugKeyboardExtension } from '../../../extensions/keyboard/DebugKeyboardExtension';
import { AiWritingExtension } from '../AiWritingExtension';
import { handleCtrlJ, matchesAiWritingShortcut } from './AiInteraction';

const TestDocument = Document.extend({
  content: 'rootBlock+',
});

const TestRootBlock = TiptapNode.create({
  name: 'rootBlock',
  group: 'block',
  content: 'baseBlock',
  addAttributes() {
    return {
      id: { default: null },
    };
  },
  parseHTML() {
    return [{ tag: 'div.root-block-outer' }];
  },
  renderHTML({ node }) {
    return ['div', { class: 'root-block-outer', 'data-id': node.attrs.id }, 0];
  },
});

const TestBaseBlock = TiptapNode.create({
  name: 'baseBlock',
  group: 'block',
  content: 'text*',
  parseHTML() {
    return [{ tag: 'p.base-block' }];
  },
  renderHTML() {
    return ['p', { class: 'base-block' }, 0];
  },
});

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
  vi.restoreAllMocks();
});

function createRootBlockDom(id: string): HTMLElement {
  const block = document.createElement('div');
  block.className = 'root-block-outer';
  block.dataset.id = id;
  block.getBoundingClientRect = () => new DOMRect(100, 120, 600, 30);
  document.body.append(block);
  cleanups.push(() => block.remove());
  return block;
}

describe('AI 写作快捷键大小写无关匹配', () => {
  it('matchesAiWritingShortcut 兼容大小写 J 且排除 Shift/Alt 组合键', () => {
    expect(matchesAiWritingShortcut(new KeyboardEvent('keydown', { key: 'j', metaKey: true }))).toBe(true);
    expect(matchesAiWritingShortcut(new KeyboardEvent('keydown', { key: 'J', metaKey: true }))).toBe(true);
    expect(matchesAiWritingShortcut(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true }))).toBe(true);
    expect(matchesAiWritingShortcut(new KeyboardEvent('keydown', { key: 'J', ctrlKey: true }))).toBe(true);
    expect(matchesAiWritingShortcut(new KeyboardEvent('keydown', { key: 'J', metaKey: true, altKey: true }))).toBe(false);
    expect(matchesAiWritingShortcut(new KeyboardEvent('keydown', { key: 'J', ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(matchesAiWritingShortcut(new KeyboardEvent('keydown', { key: 'J' }))).toBe(false);
  });

  it('handleCtrlJ 在大写锁定（event.key === "J"）下仍触发 AI 提示框，且不误拦带 Shift/Alt 的组合键', () => {
    setActivePinia(createPinia());
    createRootBlockDom('rb-j-1');
    const showAiPrompt = vi.fn();
    const posUtils = {
      getCursorInfo: () => ({
        blockInfo: {
          rootBlock: { node: { attrs: { id: 'rb-j-1' } } },
          contentBlock: { node: { type: { name: 'baseBlock' } } },
        },
      }),
    };
    const baseContext = {
      view: {},
      $cursor: { pos: 2 },
      getPosUtils: () => posUtils,
      getUIStore: () => ({ showAiPrompt }),
      debugLog: () => {},
    };

    const capsMetaEvent = new KeyboardEvent('keydown', {
      key: 'J',
      code: 'KeyJ',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    expect(handleCtrlJ({ ...baseContext, event: capsMetaEvent })).toBe(true);
    expect(capsMetaEvent.defaultPrevented).toBe(true);
    expect(showAiPrompt).toHaveBeenCalledTimes(1);

    const capsCtrlEvent = new KeyboardEvent('keydown', {
      key: 'J',
      code: 'KeyJ',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    expect(handleCtrlJ({ ...baseContext, event: capsCtrlEvent })).toBe(true);
    expect(capsCtrlEvent.defaultPrevented).toBe(true);
    expect(showAiPrompt).toHaveBeenCalledTimes(2);

    // 排除 Cmd+Alt+J / Ctrl+Shift+J（开发者工具控制台等系统组合键）。
    const altCombo = new KeyboardEvent('keydown', {
      key: 'J',
      code: 'KeyJ',
      metaKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    expect(handleCtrlJ({ ...baseContext, event: altCombo })).toBe(false);
    expect(altCombo.defaultPrevented).toBe(false);

    const shiftCombo = new KeyboardEvent('keydown', {
      key: 'J',
      code: 'KeyJ',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    expect(handleCtrlJ({ ...baseContext, event: shiftCombo })).toBe(false);
    expect(shiftCombo.defaultPrevented).toBe(false);
    expect(showAiPrompt).toHaveBeenCalledTimes(2);
  });

  it('在真实编辑器内开启大写锁定按 Mod+J 可通过 KeyboardRegistry 打开 AI 写作框', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const uiStore = useUIStore();

    const host = document.createElement('div');
    document.body.append(host);
    let resolveCreated!: () => void;
    const createdPromise = new Promise<void>((resolve) => {
      resolveCreated = resolve;
    });
    const editor = new Editor({
      element: host,
      extensions: [TestDocument, TestRootBlock, TestBaseBlock, Text, KeyboardListener, AiWritingExtension],
      onCreate: () => {
        resolveCreated();
      },
      content: {
        type: 'doc',
        content: [
          {
            type: 'rootBlock',
            attrs: { id: 'rb-editor-j' },
            content: [{ type: 'baseBlock', content: [{ type: 'text', text: '段落内容' }] }],
          },
        ],
      },
    });
    cleanups.push(() => {
      editor.destroy();
      host.remove();
    });
    await createdPromise;

    const blockEl = host.querySelector('.root-block-outer[data-id="rb-editor-j"]');
    if (blockEl instanceof HTMLElement) {
      blockEl.getBoundingClientRect = () => new DOMRect(100, 120, 600, 30);
    }

    editor.view.dom.focus();
    editor.commands.setTextSelection(3);

    const isMac = /Mac|iPod|iPhone|iPad/.test(navigator.platform);
    const event = new KeyboardEvent('keydown', {
      key: 'J',
      code: 'KeyJ',
      ...(isMac ? { metaKey: true } : { ctrlKey: true }),
      bubbles: true,
      cancelable: true,
    });
    editor.view.dom.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(uiStore.aiPromptVisible).toBe(true);
    expect(uiStore.aiPromptTargetBlockId).toBe('rb-editor-j');
  });

  it('调试快捷键扩展在大写锁定时对 Alt+D/N/P 也保持大小写无关', () => {
    const groupSpy = vi.spyOn(console, 'group').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'groupEnd').mockImplementation(() => {});

    const host = document.createElement('div');
    document.body.append(host);
    const editor = new Editor({
      element: host,
      extensions: [TestDocument, TestRootBlock, TestBaseBlock, Text, DebugKeyboardExtension],
      content: {
        type: 'doc',
        content: [
          {
            type: 'rootBlock',
            attrs: { id: 'rb-debug' },
            content: [{ type: 'baseBlock', content: [{ type: 'text', text: '调试正文' }] }],
          },
        ],
      },
    });
    cleanups.push(() => {
      editor.destroy();
      host.remove();
    });

    editor.view.dom.focus();
    editor.commands.setTextSelection(3);

    for (const upperKey of ['D', 'N', 'P']) {
      groupSpy.mockClear();
      const event = new KeyboardEvent('keydown', {
        key: upperKey,
        code: `Key${upperKey}`,
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      editor.view.dom.dispatchEvent(event);
      expect(groupSpy).toHaveBeenCalled();
    }
  });
});

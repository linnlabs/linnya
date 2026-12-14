// @vitest-environment jsdom

import { Editor, Node as TiptapNode } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Text from '@tiptap/extension-text';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, shallowRef, type App } from 'vue';
import { useUIStore } from '../../../../../shared/stores/ui';
import { EDITOR_KEY } from '../../../core/tokens';
import { createSlashMenuItems } from '../../SlashMenu/definitions/slashMenuItems';
import AiWriting from './AiWriting.vue';

vi.mock('../../../ui/useEditorLocalization', () => ({
  useEditorLocalization: () => ({
    editorMessage: (key: string) => ({
      'editor.aiWriting.placeholder': 'AI 写作... (Shift+Enter 换行，按下空格键取消) ',
      'editor.aiWriting.cancel': '取消 (Esc)',
      'editor.aiWriting.submit': '生成 (Enter)',
      'editor.slash.item.aiWriting': 'AI 写作',
    }[key] ?? key),
  }),
}));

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
let frameCallbacks: FrameRequestCallback[] = [];

async function flushTicksAndAnimationFrames(): Promise<void> {
  await nextTick();
  await nextTick();
  const pending = frameCallbacks;
  frameCallbacks = [];
  for (const callback of pending) {
    callback(performance.now());
  }
  await nextTick();
  await nextTick();
}

function mountAiWritingHarness(initialText: string, options: { initialVisible?: boolean } = {}) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const uiStore = useUIStore();

  const mainFlow = document.createElement('div');
  mainFlow.className = 'main-flow';
  mainFlow.getBoundingClientRect = () => new DOMRect(200, 0, 800, 900);
  document.body.append(mainFlow);

  const editorHost = document.createElement('div');
  mainFlow.append(editorHost);

  const editor = new Editor({
    element: editorHost,
    extensions: [TestDocument, TestRootBlock, TestBaseBlock, Text],
    editorProps: { handleScrollToSelection: () => true },
    content: {
      type: 'doc',
      content: [
        {
          type: 'rootBlock',
          attrs: { id: 'rb-ai-1' },
          content: [
            {
              type: 'baseBlock',
              content: initialText ? [{ type: 'text', text: initialText }] : [],
            },
          ],
        },
      ],
    },
  });

  const blockEl = editorHost.querySelector('.root-block-outer[data-id="rb-ai-1"]');
  if (blockEl instanceof HTMLElement) {
    blockEl.getBoundingClientRect = () => new DOMRect(240, 120, 600, 32);
  }

  if (options.initialVisible) {
    uiStore.showAiPrompt({
      position: { top: 160 },
      targetBlockId: 'rb-ai-1',
      triggerPos: 2,
    });
  }

  const editorRef = shallowRef<Editor | null>(editor);
  const appHost = document.createElement('div');
  document.body.append(appHost);

  const app: App = createApp({
    setup() {
      return () => h(AiWriting, {
        isVisible: uiStore.aiPromptVisible,
        position: uiStore.aiPromptPosition,
        targetBlockId: uiStore.aiPromptTargetBlockId,
      });
    },
    provide: {
      [EDITOR_KEY as symbol]: editorRef,
    },
  });
  app.use(pinia);
  app.mount(appHost);

  cleanups.push(() => {
    app.unmount();
    editor.destroy();
    appHost.remove();
    mainFlow.remove();
    // 清理 Teleport + Transition 在 jsdom 无 transitionend 时残留的离场节点。
    document.body.querySelectorAll('.ai-writing-container-horizontal').forEach((node) => node.remove());
  });

  return { editor, uiStore, mainFlow };
}

beforeEach(() => {
  frameCallbacks = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frameCallbacks.push(cb);
    return frameCallbacks.length;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
});

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AI 写作输入条打开后的焦点归属', () => {
  it('从斜杠菜单项点击触发 AI 写作后焦点进入提示词输入框，直接输入不改写正文', async () => {
    const { editor, uiStore } = mountAiWritingHarness('/ai');
    const menuOptionButton = document.createElement('button');
    menuOptionButton.textContent = 'AI 写作';
    document.body.append(menuOptionButton);
    cleanups.push(() => menuOptionButton.remove());

    // 模拟鼠标点击斜杠菜单项或命令条下拉项：焦点落在菜单按钮上，编辑器此时未聚焦。
    menuOptionButton.focus();
    expect(editor.view.hasFocus()).toBe(false);

    const { items } = createSlashMenuItems((key: string) => key);
    const aiWritingItem = items.find((item) => item.id === 'aiWriting');
    expect(aiWritingItem).toBeDefined();

    const range = { from: 2, to: 5 };
    aiWritingItem!.command({ editor, range });

    // 推进微任务与下一动画帧，检验是否存在编辑器延迟聚焦把焦点抢回正文。
    await flushTicksAndAnimationFrames();

    const textarea = document.body.querySelector<HTMLTextAreaElement>('textarea.ai-writing-textarea-horizontal');
    expect(uiStore.aiPromptVisible).toBe(true);
    expect(textarea).not.toBeNull();
    expect(document.activeElement).toBe(textarea);
    expect(editor.state.doc.textContent).toBe('');

    // 在当前焦点元素直接输入提示词，内容应写入 AI 写作输入框且正文保持不变。
    if (document.activeElement instanceof HTMLTextAreaElement) {
      document.activeElement.value = '请帮我总结本段';
      document.activeElement.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await nextTick();

    expect(textarea?.value).toBe('请帮我总结本段');
    expect(editor.state.doc.textContent).toBe('');
  });

  it('从斜杠菜单打开 AI 写作后输入条为空时直接按空格键应取消输入条', async () => {
    const { editor, uiStore } = mountAiWritingHarness('/ai');
    const menuOptionButton = document.createElement('button');
    document.body.append(menuOptionButton);
    cleanups.push(() => menuOptionButton.remove());
    menuOptionButton.focus();

    const { items } = createSlashMenuItems((key: string) => key);
    const aiWritingItem = items.find((item) => item.id === 'aiWriting');
    aiWritingItem!.command({ editor, range: { from: 2, to: 5 } });

    await flushTicksAndAnimationFrames();

    const textarea = document.body.querySelector<HTMLTextAreaElement>('textarea.ai-writing-textarea-horizontal');
    expect(document.activeElement).toBe(textarea);

    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }),
    );
    await flushTicksAndAnimationFrames();

    expect(uiStore.aiPromptVisible).toBe(false);
  });

  it('组件首次挂载时若已处于可见状态也应立即聚焦提示词输入框', async () => {
    mountAiWritingHarness('', { initialVisible: true });
    await flushTicksAndAnimationFrames();

    const textarea = document.body.querySelector<HTMLTextAreaElement>('textarea.ai-writing-textarea-horizontal');
    expect(textarea).not.toBeNull();
    expect(document.activeElement).toBe(textarea);
  });
});

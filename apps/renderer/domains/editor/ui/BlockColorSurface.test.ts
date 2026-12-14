// @vitest-environment jsdom

import { createPinia } from 'pinia';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Editor } from '@tiptap/vue-3';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { Decoration } from '@tiptap/pm/view';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import { createRootBlockShellView } from '../core/schema/RootBlockShellView';
import { createRootBlockDomNodeView } from '../features/RenderVirtualization/view/RootBlockDomNodeView';
import { resetRootBlockNodeViewLifecycleRegistry } from '../features/RenderVirtualization/state/nodeViewLifecycle';
import { resetRootBlockRuntimeRegistry } from '../features/RenderVirtualization/runtime/RootBlockRuntimeRegistry';
import { RootBlockHistory } from '../features/BlockHistory/utils/RootBlockHistory';
import BlockView from './BlockView.vue';

const EDITOR_STYLES_DIR = resolve(__dirname, '../styles');

function loadEditorCss(...relativePaths: string[]): HTMLStyleElement {
  const style = document.createElement('style');
  style.textContent = relativePaths
    .map(relativePath => readFileSync(resolve(EDITOR_STYLES_DIR, relativePath), 'utf8'))
    .join('\n');
  document.head.appendChild(style);
  return style;
}

const rootBlockType = { name: 'rootBlock' };

function createFakeRootBlockNode(options: {
  id: string;
  contentType: string;
  backgroundColor?: string | null;
  textColor?: string | null;
}): ProseMirrorNode {
  return {
    type: rootBlockType,
    attrs: {
      id: options.id,
      annotations: [],
      backgroundColor: options.backgroundColor ?? null,
      textColor: options.textColor ?? null,
    },
    firstChild: {
      type: { name: options.contentType },
      attrs: {},
    },
  } as unknown as ProseMirrorNode;
}

function mountBlockView(node: ProseMirrorNode) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const fakeEditor = {} as Editor;
  const app = createApp({
    provide: {
      onDragStart: () => undefined,
      decorationClasses: '',
    },
    render: () => h(BlockView, {
      editor: fakeEditor,
      node,
      selected: false,
      getPos: () => 0,
    }),
  });
  app.component('NodeViewWrapper', {
    template: '<div v-bind="$attrs"><slot /></div>',
  });
  app.component('NodeViewContent', {
    template: '<div v-bind="$attrs"><slot /></div>',
  });
  app.use(createPinia());
  app.mount(host);
  return {
    host,
    dispose() {
      app.unmount();
      host.remove();
    },
  };
}

const cleanups: Array<() => void> = [];
const owner = {};

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
  resetRootBlockRuntimeRegistry(owner);
  resetRootBlockNodeViewLifecycleRegistry(owner);
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

describe('块背景色与版本对比隔离', () => {
  it('块颜色只挂成自定义变量而非直接铺在 root-block 上，代码块与正文都能消费该变量且历史壳不继承', async () => {
    const styleEl = loadEditorCss(
      'components/Block.css',
      'blocks/code/CodeBlockView.css',
      'features/block-history/BlockHistoryLayout.css',
    );
    cleanups.push(() => styleEl.remove());

    const node = createFakeRootBlockNode({
      id: 'rb-code-1',
      contentType: 'codeBlock',
      backgroundColor: 'red_bg',
    });

    const mounted = mountBlockView(node);
    cleanups.push(mounted.dispose);
    await nextTick();

    const outer = mounted.host.querySelector('.root-block-outer') as HTMLElement | null;
    const rootBlock = mounted.host.querySelector('.root-block') as HTMLElement | null;
    const content = mounted.host.querySelector('.root-block > .content') as HTMLElement | null;
    expect(outer).not.toBeNull();
    expect(rootBlock).not.toBeNull();
    expect(content).not.toBeNull();

    // root-block 自身不能直接写 background-color，否则进入历史模式会把标题栏和时间轴一起染色。
    expect(rootBlock!.style.getPropertyValue('background-color')).toBe('');
    expect(rootBlock!.style.getPropertyValue('--root-block-bg')).toBe('var(--block-bg-red)');
    expect(outer!.getAttribute('data-background-color')).toBe('red_bg');

    // 正文容器和代码块表面都通过 --root-block-bg 消费块背景色，且代码块未设色时仍保留默认底色变量。
    const codeOuter = document.createElement('div');
    codeOuter.className = 'code-block-outer';
    const codeBlock = document.createElement('div');
    codeBlock.className = 'code-block editor-block';
    const pre = document.createElement('pre');
    codeBlock.appendChild(pre);
    codeOuter.appendChild(codeBlock);
    content!.appendChild(codeOuter);

    expect(['transparent', 'rgba(0, 0, 0, 0)']).toContain(getComputedStyle(rootBlock!).backgroundColor);
    expect(getComputedStyle(content!).backgroundColor).toBe('var(--root-block-bg, transparent)');
    expect(getComputedStyle(codeBlock).backgroundColor).toBe('var(--root-block-bg, var(--code-block-bg))');
    expect(getComputedStyle(pre).backgroundColor).toBe('var(--root-block-bg, var(--code-block-bg))');

    // 模拟进入历史 side-by-side 模式：标题栏、右侧历史面板与时间轴都不应继承外层块背景色。
    rootBlock!.classList.add('history-mode', 'history-side-by-side-mode');
    const header = document.createElement('div');
    header.className = 'block-history-side-by-side-header';
    const historyPanel = document.createElement('div');
    historyPanel.className = 'history-side-by-side-panel root-block-history-panel';
    const timeline = document.createElement('div');
    timeline.className = 'history-timeline';
    rootBlock!.prepend(header);
    rootBlock!.append(historyPanel, timeline);

    expect(getComputedStyle(header).getPropertyValue('--root-block-bg').trim()).toBe('initial');
    expect(getComputedStyle(historyPanel).getPropertyValue('--root-block-bg').trim()).toBe('initial');
    expect(getComputedStyle(timeline).getPropertyValue('--root-block-bg').trim()).toBe('initial');
    expect(getComputedStyle(content!).alignSelf).toBe('start');
  });

  it('原生虚拟化与 Shell 根块视图也通过同一套自定义变量同步和清除块背景色', () => {
    const coloredNode = createFakeRootBlockNode({
      id: 'rb-dom-1',
      contentType: 'codeBlock',
      backgroundColor: 'blue_bg',
    });
    const plainNode = createFakeRootBlockNode({
      id: 'rb-dom-1',
      contentType: 'codeBlock',
      backgroundColor: null,
    });

    const domView = createRootBlockDomNodeView(coloredNode, { runtimeRegistryOwner: owner });
    cleanups.push(() => domView.destroy?.());
    const domRootBlock = (domView.dom as HTMLElement).querySelector('.root-block') as HTMLElement;
    expect(domRootBlock.style.getPropertyValue('background-color')).toBe('');
    expect(domRootBlock.style.getPropertyValue('--root-block-bg')).toBe('var(--block-bg-blue)');

    domView.update?.(plainNode, [], undefined as never);
    expect(domRootBlock.style.getPropertyValue('--root-block-bg')).toBe('');

    const shellView = createRootBlockShellView(coloredNode, { lifecycleOwner: owner });
    cleanups.push(() => shellView.destroy?.());
    expect(shellView.rootBlockEl.style.getPropertyValue('background-color')).toBe('');
    expect(shellView.rootBlockEl.style.getPropertyValue('--root-block-bg')).toBe('var(--block-bg-blue)');

    expect(shellView.update(plainNode, [Decoration.inline(0, 1, {}, { rootBlockRenderMode: 'hydrated' })])).toBe(true);
    expect(shellView.rootBlockEl.style.getPropertyValue('--root-block-bg')).toBe('');
  });

  it('历史版本只读节点仅渲染自身快照记录的块颜色，未设色快照不带自定义块背景变量', () => {
    const renderHTML = RootBlockHistory.config.renderHTML;
    expect(typeof renderHTML).toBe('function');

    const readInnerStyle = (output: unknown): string | undefined => {
      if (!Array.isArray(output) || !Array.isArray(output[2])) return undefined;
      const attrs = output[2][1];
      if (!attrs || typeof attrs !== 'object') return undefined;
      return typeof (attrs as Record<string, unknown>).style === 'string'
        ? String((attrs as Record<string, unknown>).style)
        : undefined;
    };

    const plainOutput = renderHTML!.call(RootBlockHistory as never, {
      node: createFakeRootBlockNode({ id: 'h-1', contentType: 'codeBlock', backgroundColor: null }),
      HTMLAttributes: { 'data-id': 'h-1' },
    } as never);
    expect(readInnerStyle(plainOutput)).toBeUndefined();

    const coloredOutput = renderHTML!.call(RootBlockHistory as never, {
      node: createFakeRootBlockNode({ id: 'h-2', contentType: 'codeBlock', backgroundColor: 'red_bg' }),
      HTMLAttributes: { 'data-id': 'h-2', 'data-background-color': 'red_bg' },
    } as never);
    expect(readInnerStyle(coloredOutput)).toContain('--root-block-bg: var(--block-bg-red)');
  });
});

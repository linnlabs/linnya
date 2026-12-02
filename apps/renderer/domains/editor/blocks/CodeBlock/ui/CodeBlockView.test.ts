// @vitest-environment jsdom
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import CodeBlockView from './CodeBlockView.vue';

function createNodeViewProps(code = 'const a = 1;\nconst b = 2;') {
  return {
    editor: { isEditable: true },
    node: {
      attrs: { id: 'code-1', blockType: 'codeBlock', language: 'typescript' },
      textContent: code,
    },
    decorations: [],
    innerDecorations: [],
    view: {},
    HTMLAttributes: {},
    selected: false,
    extension: {
      options: {
        scrollMode: 'external',
        allowLanguageSelection: true,
      },
    },
    getPos: () => 0,
    updateAttributes: vi.fn(),
    deleteNode: vi.fn(),
  };
}

let dispose: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: vi.fn().mockResolvedValue(undefined),
    },
  });
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function mountCodeBlock(code?: string) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    provide: {
      onDragStart: () => undefined,
      decorationClasses: '',
    },
    render: () => h(CodeBlockView, createNodeViewProps(code)),
  }, {});
  app.config.compilerOptions = {};
  app.component('NodeViewWrapper', {
    props: ['dataNodeType', 'dataBlockId', 'dataScrollMode'],
    template: '<div class="node-view-wrapper"><slot /></div>',
  });
  app.component('NodeViewContent', {
    template: '<span class="node-view-content-stub">code</span>',
  });
  app.use(createPinia());
  app.mount(host);
  dispose = () => {
    app.unmount();
    host.remove();
  };
  return host;
}

describe('CodeBlockView', () => {
  it('只提供图标复制并切到对勾状态，不提供执行按钮', async () => {
    const host = mountCodeBlock('console.log(1)\nconsole.log(2)');
    const controls = host.querySelectorAll('.code-block-controls button');
    expect(controls.length).toBe(3);

    const copyButton = host.querySelector('.copy-button');
    expect(copyButton).toBeInstanceOf(HTMLButtonElement);
    expect(copyButton?.textContent?.trim()).toBe('');

    const runButton = Array.from(host.querySelectorAll('button')).find(btn =>
      btn.textContent?.includes('执行') || btn.getAttribute('aria-label')?.includes('Run')
    );
    expect(runButton).toBeUndefined();

    (copyButton as HTMLButtonElement).click();
    await Promise.resolve();
    await nextTick();

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('console.log(1)\nconsole.log(2)');
    expect(copyButton?.querySelector('[data-icon="copy"]')?.getAttribute('data-state')).toBe('copied');

    vi.advanceTimersByTime(1500);
    await nextTick();
    expect(copyButton?.querySelector('[data-icon="copy"]')?.getAttribute('data-state')).toBe('default');
  });

  it('支持切换自动换行与折叠代码块，折叠后仍保留 node-view-content 且可点摘要展开', async () => {
    const host = mountCodeBlock('line1\nline2\nline3');
    const wrapper = host.querySelector('.code-block-outer');
    const wrapButton = host.querySelector('.wrap-button') as HTMLButtonElement;
    const collapseButton = host.querySelector('.collapse-button') as HTMLButtonElement;

    expect(wrapper?.getAttribute('data-word-wrap')).toBeNull();
    wrapButton.click();
    await nextTick();
    expect(wrapper?.getAttribute('data-word-wrap')).toBe('true');

    expect(wrapper?.getAttribute('data-collapsed')).toBeNull();
    collapseButton.click();
    await nextTick();
    expect(wrapper?.getAttribute('data-collapsed')).toBe('true');
    expect(host.querySelector('pre code')).not.toBeNull();

    const summary = host.querySelector('.code-block-collapsed-summary') as HTMLButtonElement | null;
    expect(summary).not.toBeNull();
    expect(summary?.textContent).toContain('3');

    summary?.click();
    await nextTick();
    expect(wrapper?.getAttribute('data-collapsed')).toBeNull();
  });
});

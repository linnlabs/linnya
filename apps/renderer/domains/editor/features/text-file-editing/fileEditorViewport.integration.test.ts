// @vitest-environment jsdom
import { createPinia } from 'pinia';
import { createApp, h, nextTick } from 'vue';
import { expect, it } from 'vitest';
import { resolveEditorScrollRoot } from '../../ui/runtime/resolveEditorScrollRoot';
import MarkdownFileEditor from './ui/MarkdownFileEditor.vue';
import TextFileEditor from './ui/TextFileEditor.vue';

it.each([
  ['SKILL.md', MarkdownFileEditor],
  ['script.ts', TextFileEditor],
] as const)('独立打开 %s 或嵌在同名外层时，解析到文件自己的双轴滚动视口', async (label, component) => {
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({ render: () => h(component, { modelValue: '正文', label }) });
  try {
    app.use(createPinia());
    app.mount(host);
    await nextTick();
    const dom = host.querySelector('.ProseMirror');
    const viewport = host.querySelector('[data-overlayscrollbars-viewport]');
    expect(viewport).toBeInstanceOf(HTMLElement);
    const editor = { view: { dom } };
    expect(resolveEditorScrollRoot(editor)).toBe(viewport);
    host.className = 'editor-shell';
    expect(resolveEditorScrollRoot(editor)).toBe(viewport);
  } finally {
    app.unmount();
    host.remove();
  }
});

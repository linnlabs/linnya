// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { effectScope, ref, shallowRef } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import type { Editor } from '@tiptap/vue-3';
import { useReadingTypographyView } from '../orchestration/useReadingTypographyView';
import { useReadingTypographyStore } from '../store/readingTypographyStore';

// jsdom 的 userAgent 不是 Mac，快捷键走 Ctrl。
const press = (key: string, modifiers: KeyboardEventInit = { ctrlKey: true }) => new KeyboardEvent('keydown', { key, cancelable: true, ...modifiers });

function setup() {
  const scope = effectScope();
  const view = scope.run(() => useReadingTypographyView({
    editor: shallowRef<Editor | null>(null),
    container: ref<HTMLElement | null>(null),
    engine: null,
    onRelayout: () => undefined,
  }));
  if (!view) throw new Error('reading typography view was not created');
  return { view, store: useReadingTypographyStore() };
}

beforeEach(() => {
  setActivePinia(createPinia());
});

describe('文档视图的阅读排版', () => {
  it('默认标准字号、界面字体，不覆盖字体变量', () => {
    const { view } = setup();
    expect(view.style.value).toEqual({ '--editor-reading-scale': '1' });
  });

  it('快捷键逐档调大调小，到两端停住；⌘0 只把字号恢复到标准、字体不动', () => {
    const { view, store } = setup();
    store.setFont('song');

    const sizes: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      view.handleKeydown(press('='));
      sizes.push(store.fontSize);
    }
    expect(sizes).toEqual([17, 18, 20, 20]);
    expect(view.style.value['--editor-reading-scale']).toBe('1.25');

    for (let i = 0; i < 5; i += 1) view.handleKeydown(press('-'));
    expect(store.fontSize).toBe(14);

    const reset = press('0');
    view.handleKeydown(reset);
    expect(reset.defaultPrevented).toBe(true);
    expect(store.fontSize).toBe(16);
    expect(store.font).toBe('song');
    expect(view.style.value['--editor-reading-font-family']).toContain('Songti SC');
  });

  it('不是调字号的组合键不拦截，编辑快捷键照常', () => {
    const { view, store } = setup();
    const other = [press('b'), press('=', { ctrlKey: true, altKey: true }), press('=', {})];
    other.forEach(event => view.handleKeydown(event));
    expect(other.every(event => !event.defaultPrevented)).toBe(true);
    expect(store.fontSize).toBe(16);
  });

  it('恢复默认两项一起恢复', () => {
    const { store } = setup();
    store.setFontSize(20);
    store.setFont('song');
    store.reset();
    expect({ fontSize: store.fontSize, font: store.font }).toEqual({ fontSize: 16, font: 'sans' });
  });
});

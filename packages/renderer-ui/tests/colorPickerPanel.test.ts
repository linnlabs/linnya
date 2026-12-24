// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import {
  ColorEditor,
  ColorPickerPanel,
  ColorSwatchGrid,
  type ColorPickerOption,
} from '@linnya/renderer-ui';

type TestColorKey = 'color.red';

const COLOR: ColorPickerOption<TestColorKey> = {
  value: 'red_text',
  labelKey: 'color.red',
  label: 'Red',
  cssVar: '--test-red',
  fallbackHex: '#d44c47',
};

const mountedApps: Array<{ readonly app: App; readonly host: HTMLDivElement }> = [];

function mount(render: () => ReturnType<typeof h>): HTMLDivElement {
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({ render });
  app.mount(host);
  mountedApps.push({ app, host });
  return host;
}

function swatches(host: HTMLElement): HTMLButtonElement[] {
  return [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
}

function current(host: HTMLElement): string[] {
  return swatches(host).filter(cell => cell.getAttribute('aria-checked') === 'true')
    .map(cell => cell.dataset['colorValue'] ?? '');
}

function press(target: Element, key: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

afterEach(() => {
  while (mountedApps.length > 0) {
    const mounted = mountedApps.pop();
    mounted?.app.unmount();
    mounted?.host.remove();
  }
  document.documentElement.style.removeProperty('--test-red');
});

describe('ColorPickerPanel', () => {
  it('用业务文案解析器命名色块，选择结果原样交还业务侧', async () => {
    const onSelectText = vi.fn();
    const host = mount(() => h(ColorPickerPanel, {
      showBackground: false,
      textColors: [COLOR],
      currentTextValue: 'red_text',
      labelResolver: (key: string) => `resolved:${key}`,
      onSelectText,
    }));
    await nextTick();

    expect(current(host)).toEqual(['red_text']);
    const cell = swatches(host).find(item => item.dataset['colorValue'] === 'red_text');
    expect(cell?.getAttribute('aria-label')).toBe('resolved:color.red');
    cell?.click();
    expect(onSelectText).toHaveBeenCalledWith(COLOR);
  });

  it('背景与文字各自清除；没有颜色时标第一格，颜色不一致时哪格都不标', async () => {
    const onClear = vi.fn();
    const host = mount(() => h(ColorPickerPanel, {
      backgroundColors: [COLOR],
      textColors: [COLOR],
      currentBackgroundValue: null,
      currentTextValue: undefined,
      onClear,
    }));
    await nextTick();

    const groups = [...host.querySelectorAll<HTMLElement>('[role="radiogroup"]')];
    expect(groups.map(group => current(group))).toEqual([[''], []]);
    for (const group of groups) swatches(group)[0]?.click();
    expect(onClear.mock.calls).toEqual([['background'], ['text']]);
  });

  it('按主题解析色值标记当前颜色，主题变量缺失时仍使用回退值', async () => {
    document.documentElement.style.setProperty('--test-red', '#AABBCC');
    const themed = mount(() => h(ColorPickerPanel, {
      showBackground: false,
      textColors: [COLOR],
      currentTextValue: '#aabbcc',
      compareMode: 'by-resolved-hex',
    }));
    await nextTick();
    expect(current(themed)).toEqual(['red_text']);

    document.documentElement.style.removeProperty('--test-red');
    const fallback = mount(() => h(ColorPickerPanel, {
      showBackground: false,
      textColors: [COLOR],
      currentTextValue: '#D44C47',
      compareMode: 'by-resolved-hex',
    }));
    await nextTick();
    expect(current(fallback)).toEqual(['red_text']);
  });
});

describe('ColorSwatchGrid 键盘', () => {
  it('Tab 只停一次，方向键按行列移动，不越界，也不传给外层菜单', async () => {
    const onMenuKey = vi.fn();
    const options = Array.from({ length: 15 }, (_, index) => ({
      value: `c${index}`, label: `颜色 ${index}`, color: '#123456',
    }));
    // 加上“无颜色”共 16 格，排成两行、每行 8 格。
    const host = mount(() => h('div', { onKeydown: onMenuKey }, [
      h(ColorSwatchGrid, { options, label: '颜色', modelValue: 'c1', emptyOption: { label: '无颜色' } }),
    ]));
    await nextTick();
    const cells = swatches(host);
    expect(cells.filter(cell => cell.tabIndex === 0)).toEqual([cells[2]]);

    cells[2]?.focus();
    const walk = async (key: string) => {
      if (document.activeElement) press(document.activeElement, key);
      await nextTick();
      return cells.findIndex(cell => cell === document.activeElement);
    };
    expect(await walk('ArrowRight')).toBe(3);
    expect(await walk('ArrowDown')).toBe(11);
    expect(await walk('ArrowDown')).toBe(11);
    expect(await walk('ArrowUp')).toBe(3);
    expect(onMenuKey).not.toHaveBeenCalled();
    expect(cells.filter(cell => cell.tabIndex === 0)).toEqual([cells[3]]);
  });
});

describe('ColorEditor', () => {
  function mountEditor(initialColor: string | null) {
    const onApply = vi.fn();
    const onCancel = vi.fn();
    const host = mount(() => h(ColorEditor, { initialColor, onApply, onCancel }));
    const input = host.querySelector<HTMLInputElement>('input:not([type="range"])');
    const hue = host.querySelector<HTMLInputElement>('input[type="range"]');
    const plane = host.querySelector<HTMLElement>('[role="slider"]:not(input)');
    const [cancel, apply] = [...host.querySelectorAll('button')];
    if (!input || !hue || !plane || !cancel || !apply) throw new Error('自定义颜色面板不完整');
    const type = async (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
    };
    return { onApply, onCancel, input, hue, plane, cancel, apply, type };
  }

  it('色号填错时保留输入、不能应用；改对后只在应用时交出一次颜色', async () => {
    const editor = mountEditor('#2563EB');
    await editor.type('#12');
    expect(editor.input.value).toBe('#12');
    expect(editor.apply.disabled).toBe(true);
    press(editor.input, 'Enter');
    expect(editor.onApply).not.toHaveBeenCalled();

    await editor.type('123abc');
    expect(editor.apply.disabled).toBe(false);
    editor.apply.click();
    expect(editor.onApply.mock.calls).toEqual([['#123ABC']]);
    editor.cancel.click();
    expect(editor.onCancel).toHaveBeenCalledOnce();
  });

  it('把明度降到黑色再调回来，色相不丢', async () => {
    const editor = mountEditor('#0000FF');
    for (let step = 0; step < 10; step += 1) {
      editor.plane.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true }));
    }
    await nextTick();
    expect(editor.input.value).toBe('#000000');
    for (let step = 0; step < 10; step += 1) {
      editor.plane.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', shiftKey: true, bubbles: true }));
    }
    await nextTick();
    expect(editor.input.value).toBe('#0000FF');
  });
});

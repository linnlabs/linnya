// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';
import { OptionGroup, type OptionGroupItem } from '@linnya/renderer-ui';

type Size = 'small' | 'standard' | 'large' | 'huge';

const SIZES: readonly OptionGroupItem<Size>[] = [
  { value: 'small', label: '小' },
  { value: 'standard', label: '标准' },
  { value: 'large', label: '大', disabled: true },
  { value: 'huge', label: '特大' },
];

const apps: App[] = [];

function mountGroup(initial: Size, accept: (next: Size) => boolean = () => true) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const value = ref<Size>(initial);
  const requested: Size[] = [];
  const app = createApp({
    render: () =>
      h(OptionGroup<Size>, {
        modelValue: value.value,
        options: SIZES,
        label: '字号',
        'onUpdate:modelValue': (next: Size) => {
          requested.push(next);
          if (accept(next)) value.value = next;
        },
      }),
  });
  app.mount(host);
  apps.push(app);
  const radio = (name: string): HTMLButtonElement => {
    const found = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(
      (item) => item.textContent?.trim() === name,
    );
    if (!found) throw new Error(`没有选项 ${name}`);
    return found;
  };
  const checked = (): string[] =>
    [...host.querySelectorAll('[role="radio"][aria-checked="true"]')].map((item) => item.textContent?.trim() ?? '');
  const press = async (key: string): Promise<void> => {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await nextTick();
  };
  return { host, requested, radio, checked, press };
}

afterEach(() => {
  while (apps.length > 0) apps.pop()?.unmount();
  document.body.innerHTML = '';
});

describe('OptionGroup', () => {
  it('是一组单选项：点别的项才发出新值，点当前项和禁用项都不动', async () => {
    const group = mountGroup('standard');
    expect(group.host.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('字号');
    expect(group.host.querySelector('[role="tab"]')).toBeNull();

    group.radio('标准').click();
    group.radio('大').click();
    expect(group.requested).toEqual([]);

    group.radio('特大').click();
    await nextTick();
    expect(group.requested).toEqual(['huge']);
    expect(group.checked()).toEqual(['特大']);
  });

  it('Tab 只停在当前项，方向键边移动边选中，跳过禁用项并首尾相接', async () => {
    const group = mountGroup('standard');
    const stops = [...group.host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].filter((item) => item.tabIndex === 0);
    expect(stops).toEqual([group.radio('标准')]);

    group.radio('标准').focus();
    await group.press('ArrowRight');
    expect(group.checked()).toEqual(['特大']);
    expect(document.activeElement).toBe(group.radio('特大'));

    await group.press('ArrowRight');
    expect(group.checked()).toEqual(['小']);
    await group.press('ArrowLeft');
    expect(group.checked()).toEqual(['特大']);
  });

  it('调用方没有接受新值时仍标着原来的项', async () => {
    const group = mountGroup('small', () => false);
    group.radio('标准').click();
    await nextTick();
    expect(group.requested).toEqual(['standard']);
    expect(group.checked()).toEqual(['小']);
  });
});

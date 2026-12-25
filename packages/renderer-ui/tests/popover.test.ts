// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, type App, type VNode } from 'vue';
import { PopoverRow } from '@linnya/renderer-ui';

const apps: App[] = [];

function mount(render: () => VNode): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({ render });
  app.mount(host);
  apps.push(app);
  return host;
}

function button(host: HTMLElement, name: string): HTMLButtonElement {
  const found = [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === name);
  if (!found) throw new Error(`没有名为 ${name} 的按钮`);
  return found;
}

afterEach(() => {
  while (apps.length > 0) apps.pop()?.unmount();
  document.body.innerHTML = '';
});

describe('PopoverRow', () => {
  it('整行是一个按钮时，语义与事件落在行上，禁用后点不动', () => {
    const click = vi.fn();
    const host = mount(() =>
      h('div', [
        h(PopoverRow, { label: '资料', role: 'option', 'aria-selected': 'true', onClick: click }),
        h(PopoverRow, { label: '回收站', role: 'option', disabled: true, onClick: click }),
      ]),
    );

    const [enabled, disabled] = host.querySelectorAll<HTMLElement>('[role="option"]');
    expect(enabled.getAttribute('aria-selected')).toBe('true');
    enabled.click();
    disabled.click();
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('行尾另有按钮时，整行的动作和行尾按钮互不触发，也不出现按钮套按钮', () => {
    const activate = vi.fn();
    const pin = vi.fn();
    const host = mount(() =>
      h(
        PopoverRow,
        { split: true, label: '今天到期', description: '截止日期是今天', onActivate: activate },
        { trailing: () => h('button', { type: 'button', onClick: pin }, '置顶') },
      ),
    );

    button(host, '今天到期截止日期是今天').click();
    expect(activate).toHaveBeenCalledTimes(1);
    expect(pin).not.toHaveBeenCalled();

    button(host, '置顶').click();
    expect(pin).toHaveBeenCalledTimes(1);
    expect(activate).toHaveBeenCalledTimes(1);
    expect(host.querySelector('button button')).toBeNull();
  });
});

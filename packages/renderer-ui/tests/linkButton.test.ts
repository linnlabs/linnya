// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h, ref, type App } from 'vue';
import { LinkButton, type LinkButtonExposed, type LinkButtonProps } from '@linnya/renderer-ui';

const mountedApps: Array<{ readonly app: App; readonly host: HTMLDivElement }> = [];

function mountLinkButton(
  props: LinkButtonProps & Record<string, unknown> = {},
  slots: { readonly icon?: boolean; readonly trailing?: boolean } = {},
): HTMLButtonElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    render: () => h(LinkButton, props, {
      default: () => '展开全部',
      ...(slots.icon ? { icon: () => h('svg', { 'data-icon': 'leading' }) } : {}),
      ...(slots.trailing ? { trailing: () => h('svg', { 'data-icon': 'trailing' }) } : {}),
    }),
  });
  app.mount(host);
  mountedApps.push({ app, host });
  const button = host.querySelector('button');
  if (!(button instanceof HTMLButtonElement)) throw new Error('LinkButton root not found');
  return button;
}

afterEach(() => {
  while (mountedApps.length > 0) {
    const mounted = mountedApps.pop();
    mounted?.app.unmount();
    mounted?.host.remove();
  }
});

describe('LinkButton', () => {
  it('渲染原生 button，默认 type=button，属性、class 与点击事件落在原生按钮上', () => {
    let clicks = 0;
    const button = mountLinkButton({
      class: 'consumer-link',
      'aria-expanded': 'false',
      'data-owner': 'consumer',
      onClick: () => { clicks += 1; },
    });

    expect(button.type).toBe('button');
    expect(button.classList.contains('consumer-link')).toBe(true);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.dataset.owner).toBe('consumer');
    expect(button.textContent).toBe('展开全部');

    button.click();
    expect(clicks).toBe(1);
  });

  it('disabled 使用原生语义并阻止点击', () => {
    let clicks = 0;
    const button = mountLinkButton({ disabled: true, onClick: () => { clicks += 1; } });

    button.click();
    expect(button.disabled).toBe(true);
    expect(clicks).toBe(0);
  });

  it('行首与行尾图标插槽对辅助技术隐藏，不改变按钮文字', () => {
    const button = mountLinkButton({}, { icon: true, trailing: true });
    const leading = button.querySelector('[data-icon="leading"]')?.parentElement;
    const trailing = button.querySelector('[data-icon="trailing"]')?.parentElement;

    expect(leading?.getAttribute('aria-hidden')).toBe('true');
    expect(trailing?.getAttribute('aria-hidden')).toBe('true');
    expect(button.textContent).toBe('展开全部');
  });

  it('通过 element 暴露原生按钮元素', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const instance = ref<LinkButtonExposed | null>(null);
    const app = createApp({
      render: () => h(LinkButton, { ref: instance }, { default: () => '清理' }),
    });
    app.mount(host);
    mountedApps.push({ app, host });

    expect(instance.value?.element).toBe(host.querySelector('button'));
  });
});

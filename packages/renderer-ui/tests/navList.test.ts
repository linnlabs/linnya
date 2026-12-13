// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';
import { NavList, NavListItem } from '../src';

const mounted: { app: App; host: HTMLElement }[] = [];

function mount(render: () => ReturnType<typeof h>): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({ render });
  app.mount(host);
  mounted.push({ app, host });
  return host;
}

afterEach(() => {
  for (const { app, host } of mounted.splice(0)) {
    app.unmount();
    host.remove();
  }
});

describe('NavList / NavListItem', () => {
  it('行是原生按钮：调用方给的 role 与 aria-* 落在按钮上，选中只改外观类名', async () => {
    const selected = ref('b');
    const picked: string[] = [];
    const host = mount(() => h(NavList, { role: 'listbox', 'aria-label': '标签' }, () => ['a', 'b'].map(id => h(NavListItem, {
      key: id,
      role: 'option',
      selected: selected.value === id,
      'aria-selected': selected.value === id,
      onClick: () => picked.push(id),
    }, { default: () => id.toUpperCase(), trailing: () => '3' }))));

    const list = host.querySelector('.linnya-ui-nav-list');
    expect(list?.getAttribute('role')).toBe('listbox');
    const [first, second] = host.querySelectorAll<HTMLButtonElement>('button.linnya-ui-nav-item');
    expect(first?.getAttribute('type')).toBe('button');
    expect(first?.getAttribute('role')).toBe('option');
    expect(second?.classList.contains('linnya-ui-is-selected')).toBe(true);
    expect(second?.getAttribute('aria-selected')).toBe('true');
    expect(first?.classList.contains('linnya-ui-is-selected')).toBe(false);
    expect(first?.querySelector('.linnya-ui-nav-item__label')?.textContent).toBe('A');
    expect(first?.querySelector('.linnya-ui-nav-item__trailing')?.textContent).toBe('3');

    first?.click();
    expect(picked).toEqual(['a']);
    selected.value = 'a';
    await nextTick();
    expect(first?.classList.contains('linnya-ui-is-selected')).toBe(true);
    expect(second?.classList.contains('linnya-ui-is-selected')).toBe(false);
  });

  it('图标放在对辅助技术隐藏的槽位里；没给图标和行尾时不出现这两个槽位', () => {
    const host = mount(() => h(NavList, null, () => [
      h(NavListItem, null, { icon: () => h('svg', { 'data-icon': 'clock' }), default: () => '定时任务' }),
      h(NavListItem, null, { default: () => '外观' }),
    ]));
    const [withIcon, plain] = host.querySelectorAll('.linnya-ui-nav-item');
    const icon = withIcon?.querySelector('.linnya-ui-nav-item__icon');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(icon?.querySelector('[data-icon="clock"]')).not.toBeNull();
    expect(plain?.querySelector('.linnya-ui-nav-item__icon')).toBeNull();
    expect(plain?.querySelector('.linnya-ui-nav-item__trailing')).toBeNull();
  });

  it('禁用时用原生 disabled，不触发点击；暴露原生按钮供浮层锚定', () => {
    const onClick = vi.fn();
    const item = ref<{ element: HTMLButtonElement | null } | null>(null);
    const host = mount(() => h(NavListItem, { ref: item, disabled: true, onClick }, () => '新建'));
    const button = host.querySelector('button');
    button?.click();
    expect(button?.disabled).toBe(true);
    expect(onClick).not.toHaveBeenCalled();
    expect(item.value?.element).toBe(button);
  });
});

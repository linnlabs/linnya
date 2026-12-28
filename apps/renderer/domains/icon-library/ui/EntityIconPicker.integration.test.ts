// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick, ref } from 'vue';
import type { CustomAgentColor, CustomAgentIcon } from '@app/schemas/custom-agents';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import EntityIconPicker from './EntityIconPicker.vue';

const INITIAL_COLOR: CustomAgentColor = { background: 'rose', tone: 'solid', glyph: 'amber' };

describe('EntityIconPicker 手绘页', () => {
  let cleanup: () => void = () => {};

  beforeAll(() => {
    // jsdom 不做排版，没有这个方法；简约页打开时会用它滚到选中的图标。
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    cleanup();
    document.body.replaceChildren();
  });

  async function openPicker(initial: CustomAgentIcon) {
    const pinia = createPinia();
    setActivePinia(pinia);
    const icon = ref<CustomAgentIcon | null>(initial);
    const color = ref(INITIAL_COLOR);
    const host = document.createElement('div');
    document.body.append(host);
    const app = createApp({
      render: () => h(EntityIconPicker, {
        open: true,
        anchor: host,
        icon: icon.value ?? initial,
        color: color.value,
        'onUpdate:icon': (next: CustomAgentIcon | null) => { icon.value = next; },
        'onUpdate:color': (next: CustomAgentColor) => { color.value = next; },
      }),
    });
    app.use(pinia);
    app.mount(host);
    cleanup = () => app.unmount();
    await nextTick();

    const find = (selector: string): HTMLElement => {
      const element = document.body.querySelector<HTMLElement>(selector);
      if (!element) throw new Error(`找不到 ${selector}`);
      return element;
    };
    const click = async (selector: string) => {
      find(selector).click();
      await nextTick();
    };
    const openTab = async (label: string) => {
      const tab = [...document.body.querySelectorAll<HTMLElement>('[role=tab]')]
        .find(element => element.textContent?.trim() === label);
      if (!tab) throw new Error(`找不到“${label}”页`);
      tab.click();
      await nextTick();
    };
    return { icon, color, find, click, openTab };
  }

  it('先选背景再选人物，背景跟着生效；换成图标再换回来，图标配色和人物背景都保留', async () => {
    const { icon, color, find, click, openTab } = await openPicker({ kind: 'builtin', id: 'briefcase' });
    await openTab('手绘');
    await click('[data-testid=entity-icon-portrait-backgrounds] [data-color-value=teal]');
    expect(icon.value).toEqual({ kind: 'builtin', id: 'briefcase' });

    await click('[data-portrait-id=zhouyou]');
    expect(icon.value).toEqual({ kind: 'portrait', id: 'zhouyou', background: 'teal' });

    await openTab('简约');
    await click('[data-icon-id=briefcase]');
    expect(icon.value).toEqual({ kind: 'builtin', id: 'briefcase' });
    expect(color.value).toEqual(INITIAL_COLOR);

    await openTab('手绘');
    await click('[data-portrait-id=yiran]');
    expect(icon.value).toEqual({ kind: 'portrait', id: 'yiran', background: 'teal' });
    await click('[data-testid=entity-icon-portrait-backgrounds] [data-color-value=""]');
    expect(icon.value).toEqual({ kind: 'portrait', id: 'yiran', background: null });
    expect(find('[data-portrait-id=yiran]').getAttribute('aria-selected')).toBe('true');
  });

  it('已经用着手绘人物时，打开就在手绘页，选中的是现在的人物和背景', async () => {
    const { find } = await openPicker({ kind: 'portrait', id: 'pingan', background: 'amber' });
    expect(find('[data-portrait-id=pingan]').getAttribute('aria-selected')).toBe('true');
    expect(find('[data-testid=entity-icon-portrait-backgrounds] [data-color-value=amber]').getAttribute('aria-checked')).toBe('true');
  });
});

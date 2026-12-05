// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import { ToolbarMenuButton, type CustomSelectOption } from '../src';

let dispose: (() => void) | undefined;
afterEach(() => dispose?.());

const options: readonly CustomSelectOption<string>[] = [
  { value: 'left', text: 'Align left' },
  { isSeparator: true },
  { value: 'spread', text: 'Distribute', disabled: true, disabledReason: 'Select 3 or more' },
];

function mount(render: () => ReturnType<typeof h>) {
  const host = document.createElement('div');
  const outside = document.createElement('button');
  document.body.append(host, outside);
  const app = createApp({ render });
  app.mount(host);
  dispose = () => { app.unmount(); host.remove(); outside.remove(); };
  const trigger = host.querySelector('button');
  if (!trigger) throw new Error('Missing toolbar trigger');
  return { trigger, outside };
}

const menu = () => document.body.querySelector('[role="menu"]');
const flush = async () => { await nextTick(); await nextTick(); };

it('动作菜单：按钮展开菜单并标记展开，选中后关闭并交出值；禁用项点了无效', async () => {
  const chosen: string[] = [];
  const { trigger } = mount(() => h(ToolbarMenuButton<string>, {
    label: 'Arrange', options, onSelect: (value: string) => chosen.push(value),
  }, { default: () => h('span', 'icon') }));
  expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
  expect(trigger.querySelector('.linnya-toolbar-menu-button__arrow')).not.toBeNull();

  trigger.click(); await flush();
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  // 菜单移到 body，不留在工具条里：工具条容器的裁切与变换不影响它。
  expect(menu()?.closest('.linnya-toolbar-menu-button')).toBeNull();
  const items = [...(menu()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
  expect(items.map(item => item.textContent?.trim())).toEqual([
    'Align left',
    expect.stringContaining('Distribute'),
  ]);
  items[1]?.click(); await flush();
  expect(chosen).toEqual([]);
  expect(menu()).not.toBeNull();

  items[0]?.click(); await flush();
  expect(chosen).toEqual(['left']);
  expect(menu()).toBeNull();
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

it('Esc 关闭并把焦点还给按钮；点外面、页面滚轮与窗口缩放只关闭不抢焦点', async () => {
  const { trigger, outside } = mount(() => h(ToolbarMenuButton<string>, {
    label: 'Zoom', options,
  }, { default: () => h('span', '100%') }));

  trigger.click(); await flush();
  menu()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush();
  expect(menu()).toBeNull();
  expect(document.activeElement).toBe(trigger);

  trigger.click(); await flush();
  // 菜单里的滚轮是滚动菜单本身，不关闭。
  menu()?.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
  await flush();
  expect(menu()).not.toBeNull();
  outside.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
  await flush();
  expect(menu()).toBeNull();

  trigger.click(); await flush();
  window.dispatchEvent(new Event('resize'));
  await flush();
  expect(menu()).toBeNull();

  trigger.click(); await flush();
  outside.focus();
  outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  outside.click(); await flush();
  expect(menu()).toBeNull();
  expect(document.activeElement).toBe(outside);
});

it('自绘面板：按对话框语义打开并先聚焦面板，面板内的关闭动作把焦点还给按钮', async () => {
  const { trigger } = mount(() => h(ToolbarMenuButton, { label: 'Color', arrow: true }, {
    default: () => h('span', 'swatch'),
    panel: ({ close }: { close: () => void }) => h('button', { class: 'swatch-choice', onClick: close }, 'Red'),
  }));
  expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');

  trigger.click(); await flush();
  const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
  expect(dialog?.getAttribute('aria-label')).toBe('Color');
  expect(document.activeElement).toBe(dialog);

  dialog?.querySelector<HTMLElement>('.swatch-choice')?.click(); await flush();
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('禁用时不展开；不画箭头的“更多”按钮照常展开', async () => {
  const { trigger } = mount(() => h('div', [
    h(ToolbarMenuButton<string>, { label: 'Disabled', options, disabled: true }, { default: () => h('span', 'x') }),
    h(ToolbarMenuButton<string>, { label: 'More', options, arrow: false }, { default: () => h('span', '…') }),
  ]));
  trigger.click(); await flush();
  expect(menu()).toBeNull();

  const more = document.body.querySelectorAll<HTMLButtonElement>('.linnya-toolbar-button')[1];
  expect(more?.querySelector('.linnya-toolbar-menu-button__arrow')).toBeNull();
  more?.click(); await flush();
  expect(menu()).not.toBeNull();
});

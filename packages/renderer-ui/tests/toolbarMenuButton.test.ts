// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import { ToolbarMenuButton, type CustomSelectOption } from '../src';

let dispose: (() => void) | undefined;
afterEach(() => { dispose?.(); vi.restoreAllMocks(); });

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

// 关闭后旧菜单层还要播退场动效：期间不可交互（inert），播完才移除。这里只认还能交互的那一个。
// jsdom 不把 inert 属性反映成 HTML 特性，按祖先链上的属性判断。
const insideInert = (element: HTMLElement | null): boolean => element !== null && (element.inert || insideInert(element.parentElement));
const interactive = (selector: string) => [...document.body.querySelectorAll<HTMLElement>(selector)]
  .find(element => !insideInert(element)) ?? null;
const menu = () => interactive('[role="menu"]');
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
  // 与对话里的菜单一样有退场：旧菜单层先变成不可交互，退场播完后移除。
  expect(document.body.querySelector<HTMLElement>('.linnya-toolbar-menu-button__layer')?.inert).toBe(true);
  // 退场在 jsdom 里靠两帧 requestAnimationFrame 收尾，CI 机器忙时会超过任何固定等待：等到移除为止。
  await vi.waitFor(() => expect(document.body.querySelector('.linnya-toolbar-menu-button__layer')).toBeNull());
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
  const dialog = interactive('[role="dialog"]');
  expect(dialog?.getAttribute('aria-label')).toBe('Color');
  expect(document.activeElement).toBe(dialog);

  dialog?.querySelector<HTMLElement>('.swatch-choice')?.click(); await flush();
  expect(interactive('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('面板里的输入框组字时按 Esc 只取消候选，菜单和草稿都留着', async () => {
  const { trigger } = mount(() => h(ToolbarMenuButton, { label: 'Link' }, {
    default: () => h('span', 'link'),
    panel: () => h('input', { class: 'link-input' }),
  }));
  trigger.click(); await flush();
  const input = interactive('.link-input');
  input?.focus();

  input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true }));
  await flush();
  expect(interactive('.link-input')).toBe(input);

  input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await flush();
  expect(interactive('.link-input')).toBeNull();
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

it('按钮下方放不下时翻到上方：离按钮 8px，右对齐的菜单从右下角长出来', async () => {
  // 画布右下角的缩放菜单就是这种情况：此前动效在挂载时按“向下”选定，翻到上方后仍从上沿往下展开。
  Object.defineProperty(document.documentElement, 'clientWidth', { value: 1400, configurable: true });
  Object.defineProperty(document.documentElement, 'clientHeight', { value: 900, configurable: true });
  const isLayer = (element: HTMLElement) => element.classList.contains('linnya-toolbar-menu-button__layer');
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (isLayer(this)) return new DOMRect(0, 0, 180, 200);
    if (this.parentElement?.classList.contains('linnya-toolbar-menu-button')) return new DOMRect(700, 850, 60, 28);
    return new DOMRect(0, 0, 0, 0);
  });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return isLayer(this) ? 180 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return isLayer(this) ? 200 : 0;
  });
  const { trigger } = mount(() => h(ToolbarMenuButton<string>, {
    label: 'Zoom', options, align: 'end',
  }, { default: () => h('span', '100%') }));

  trigger.click(); await flush(); await new Promise(resolve => setTimeout(resolve, 0)); await flush();
  const layer = document.body.querySelector<HTMLElement>('.linnya-toolbar-menu-button__layer');
  expect(layer?.style.top).toBe(`${850 - 8 - 200}px`);
  expect(layer?.style.left).toBe(`${700 + 60 - 180}px`);
  expect(layer?.style.getPropertyValue('--linnya-popup-origin')).toBe('right bottom');
  expect(layer?.style.getPropertyValue('--linnya-popup-enter')).toBe('var(--popup-enter-up)');
});

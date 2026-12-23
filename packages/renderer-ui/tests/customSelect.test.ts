// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, markRaw, nextTick, ref, Transition } from 'vue';
import { CustomSelect, InlineTextInput, Modal } from '../src';
import type { CustomSelectValue } from '../src';

interface MountedCustomSelect {
  readonly host: HTMLElement;
  readonly unmount: () => void;
}

function mountUnifiedActionMenu(onSelect: (value: CustomSelectValue) => void): MountedCustomSelect {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const ContractIcon = markRaw({
    render() {
      return h('svg', { class: 'contract-icon' });
    },
  });
  const app = createApp({
    render() {
      return h(CustomSelect, {
        modelValue: null,
        semanticRole: 'menu',
        options: [
          {
            text: '移动到项目',
            iconComponent: ContractIcon,
            children: [
              {
                value: 'move-to-project:project-2',
                text: '客户项目',
                iconComponent: ContractIcon,
              },
            ],
          },
        ],
        'onUpdate:modelValue': onSelect,
      });
    },
  });
  app.mount(host);

  return {
    host,
    unmount: () => {
      app.unmount();
      host.remove();
    },
  };
}

function mountCustomSelect(
  optionsMotionDirection: 'down' | 'up' = 'down',
  optionsAlign: 'start' | 'end' = 'start',
  usePortalToBody = false,
): MountedCustomSelect {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    render() {
      return h(CustomSelect, {
        modelValue: 'model-a',
        optionsMotionDirection,
        optionsAlign,
        usePortalToBody,
        options: [
          {
            value: 'model-a',
            text: 'Model A',
            children: [
              { isGroup: true, label: '思考程度' },
              { value: 'model-a-low', text: '低' },
              { value: 'model-a-high', text: '高', selected: true },
            ],
          },
        ],
      });
    },
  });
  app.mount(host);

  return {
    host,
    unmount: () => {
      app.unmount();
      host.remove();
    },
  };
}

function mountSearchableNestedSelect(): MountedCustomSelect {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    render() {
      return h(CustomSelect, {
        modelValue: 'gpt-5.6',
        options: [
          {
            value: 'openai',
            text: 'OpenAI',
            children: [
              { value: 'gpt-5.6', text: 'GPT-5.6' },
              { value: 'gpt-5.5', text: 'GPT-5.5' },
            ],
          },
        ],
      }, {
        'options-header': () => h('input', {
          class: 'model-search',
          placeholder: '搜索模型',
        }),
      });
    },
  });
  app.mount(host);

  return {
    host,
    unmount: () => {
      app.unmount();
      host.remove();
    },
  };
}

function mountDeeplyNestedSelect(onSelect: (value: unknown) => void): MountedCustomSelect {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    render() {
      return h(CustomSelect, {
        modelValue: 'gpt-5.6',
        options: [
          {
            text: 'OpenAI',
            children: [
              {
                value: 'gpt-5.6',
                text: 'GPT-5.6 · 高',
                allowDirectSelect: true,
                children: [
                  { isGroup: true, label: '思考程度' },
                  { value: 'gpt-5.6::reasoning::low', text: '低' },
                  { value: 'gpt-5.6::reasoning::high', text: '高', selected: true },
                ],
              },
            ],
          },
        ],
        'onUpdate:modelValue': onSelect,
      });
    },
  });
  app.mount(host);

  return {
    host,
    unmount: () => {
      app.unmount();
      host.remove();
    },
  };
}

function mountOverflowingLabelSelect(): MountedCustomSelect {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    render() {
      return h(CustomSelect, {
        modelValue: null,
        optionLabelOverflow: 'marquee-on-hover',
        options: [
          {
            text: 'Provider',
            children: [
              {
                value: 'long-model',
                text: '这是一个长度明显超过子菜单可用宽度的模型名称',
              },
            ],
          },
        ],
      });
    },
  });
  app.mount(host);

  return {
    host,
    unmount: () => {
      app.unmount();
      host.remove();
    },
  };
}

function mountOverflowingLabelSelectWithoutTooltip(): MountedCustomSelect {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    render() {
      return h(CustomSelect, {
        modelValue: null,
        optionLabelOverflow: 'marquee-on-hover',
        showOptionLabelTooltip: false,
        options: [
          {
            text: 'Provider',
            children: [
              {
                value: 'long-model',
                text: '这是一个长度明显超过子菜单可用宽度的模型名称',
              },
            ],
          },
        ],
      });
    },
  });
  app.mount(host);

  return {
    host,
    unmount: () => {
      app.unmount();
      host.remove();
    },
  };
}

function mountLanguageSelect(
  showSelectedCheckmark: boolean | undefined,
  onUpdate: (value: CustomSelectValue) => void = () => undefined,
): MountedCustomSelect {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const language = ref<CustomSelectValue>('zh-CN');
  const app = createApp({
    render() {
      return h(CustomSelect, {
        modelValue: language.value,
        ...(showSelectedCheckmark === undefined ? {} : { showSelectedCheckmark }),
        options: [
          { value: 'zh-CN', text: '简体中文' },
          { value: 'en-US', text: 'English' },
        ],
        'onUpdate:modelValue': (value: CustomSelectValue) => {
          language.value = value;
          onUpdate(value);
        },
      });
    },
  });
  app.mount(host);

  return {
    host,
    unmount: () => {
      app.unmount();
      host.remove();
    },
  };
}

function mountCheckmarkSubmenuSelect(): MountedCustomSelect {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    render() {
      return h(CustomSelect, {
        modelValue: 'gpt-5.6',
        showSelectedCheckmark: true,
        options: [
          {
            value: 'openai',
            text: 'OpenAI',
            children: [
              { value: 'gpt-5.6', text: 'GPT-5.6' },
              { value: 'gpt-5.5', text: 'GPT-5.5' },
            ],
          },
          { value: 'local', text: 'Local' },
        ],
      });
    },
  });
  app.mount(host);

  return {
    host,
    unmount: () => {
      app.unmount();
      host.remove();
    },
  };
}

const mountedSelects: MountedCustomSelect[] = [];

let frameId = 0;
const animationFrames = new Map<number, FrameRequestCallback>();

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    animationFrames.set(++frameId, callback);
    return frameId;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => animationFrames.delete(id));
});

// 显式推进帧；不能同步执行 rAF，否则会掩盖 hidden 面板的焦点竞态。
async function flushRendering() {
  await nextTick();
  const frames = [...animationFrames.values()];
  animationFrames.clear();
  for (const frame of frames) frame(0);
  await nextTick();
  await nextTick();
}


afterEach(async () => {
  while (mountedSelects.length > 0) mountedSelects.pop()?.unmount();
  await flushRendering();
  await flushRendering();
  animationFrames.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('CustomSelect 子菜单交互与定位', () => {
  beforeEach(() => {
    const original = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('custom-select__submenu')) return new DOMRect(0, 0, 200, 200);
      if (this.classList.contains('custom-select__options')) return new DOMRect(100, 100, 200, 240);
      if (this.classList.contains('select-option')) return new DOMRect(100, 100, 200, 28);
      return original.call(this);
    });
  });
  it('内联面板按公开属性摆在触发器上方时，从左下角长出来', async () => {
    const mounted = mountCustomSelect('up');
    mountedSelects.push(mounted);

    const trigger = mounted.host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    trigger.click();
    await flushRendering();

    const panel = mounted.host.querySelector<HTMLElement>('.custom-select__options');
    expect(panel?.classList).toContain('linnya-dropdown-enter-active');
    expect(panel?.style.getPropertyValue('--linnya-popup-origin')).toBe('left bottom');
    expect(panel?.style.getPropertyValue('--linnya-popup-enter')).toBe('var(--popup-enter-up)');
  });

  it('块右上角的图标菜单按 optionsAlign 右沿对齐，从右上角长出来', async () => {
    // 此前调用方各自用 CSS 把面板挪到右沿，动效仍按左对齐从左上角展开，看起来像从按钮左边飞出来。
    const mounted = mountCustomSelect('down', 'end');
    mountedSelects.push(mounted);

    const trigger = mounted.host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    trigger.click();
    await flushRendering();

    const panel = mounted.host.querySelector<HTMLElement>('.custom-select__options');
    expect(panel?.classList).toContain('select-options--align-end');
    expect(panel?.style.getPropertyValue('--linnya-popup-origin')).toBe('right top');
    expect(panel?.style.getPropertyValue('--linnya-popup-enter')).toBe('var(--popup-enter-down)');
  });

  it('长选项默认省略，仅在真实溢出时于 hover 中滚动到末尾并给出完整文字提示', async () => {
    const mounted = mountOverflowingLabelSelect();
    mountedSelects.push(mounted);

    const trigger = mounted.host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    trigger.click();
    await flushRendering();

    const provider = document.querySelector('.custom-select__options .select-option');
    if (!(provider instanceof HTMLButtonElement)) throw new Error('Provider option not found');
    provider.dispatchEvent(new MouseEvent('mouseenter'));
    await flushRendering();
    await flushRendering();

    const modelOption = document.body.querySelector('.custom-select__submenu .select-option');
    const label = modelOption?.querySelector('.option-label');
    const labelText = modelOption?.querySelector('.linnya-ui-select-menu-option-label-text');
    if (!(modelOption instanceof HTMLButtonElement)) throw new Error('Model option not found');
    if (!(label instanceof HTMLElement) || !(labelText instanceof HTMLElement)) {
      throw new Error('Model option label not found');
    }
    expect(label.classList).toContain('linnya-ui-select-menu-option-label--ellipsis');
    // 文字完整可见：悬停既不滚动，也不弹出一遍同样的字。
    modelOption.dispatchEvent(new MouseEvent('mouseenter'));
    await flushRendering();
    expect(label.classList).not.toContain('linnya-ui-select-menu-option-label--scrolling');
    expect(label.title).toBe('');

    Object.defineProperties(labelText, {
      scrollWidth: { configurable: true, value: 300 },
      clientWidth: { configurable: true, value: 120 },
    });
    modelOption.dispatchEvent(new MouseEvent('mouseenter'));
    await flushRendering();

    expect(label.title).toBe('这是一个长度明显超过子菜单可用宽度的模型名称');
    expect(label.classList).toContain('linnya-ui-select-menu-option-label--scrolling');
    expect(label.style.getPropertyValue('--linnya-ui-select-menu-label-scroll-distance'))
      .toBe('180px');

    modelOption.dispatchEvent(new MouseEvent('mouseleave'));
    expect(label.classList).not.toContain('linnya-ui-select-menu-option-label--scrolling');
  });

  it('可保留长选项滚动，但关闭浏览器原生 tooltip', async () => {
    const mounted = mountOverflowingLabelSelectWithoutTooltip();
    mountedSelects.push(mounted);

    const trigger = mounted.host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    trigger.click();
    await flushRendering();

    const provider = document.querySelector('.custom-select__options .select-option');
    if (!(provider instanceof HTMLButtonElement)) throw new Error('Provider option not found');
    provider.dispatchEvent(new MouseEvent('mouseenter'));
    await flushRendering();

    const modelOption = document.body.querySelector('.custom-select__submenu .select-option');
    const label = modelOption?.querySelector('.option-label');
    const labelText = modelOption?.querySelector('.linnya-ui-select-menu-option-label-text');
    if (!(modelOption instanceof HTMLButtonElement)) throw new Error('Model option not found');
    if (!(label instanceof HTMLElement) || !(labelText instanceof HTMLElement)) {
      throw new Error('Model option label not found');
    }
    Object.defineProperties(labelText, {
      scrollWidth: { configurable: true, value: 300 },
      clientWidth: { configurable: true, value: 120 },
    });
    modelOption.dispatchEvent(new MouseEvent('mouseenter'));
    await flushRendering();

    expect(label.classList).toContain('linnya-ui-select-menu-option-label--scrolling');
    expect(label.title).toBe('');
  });

  it('triggerTooltip 改用共享悬停提示，selected-value 插槽可替换触发器内容', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render() {
        return h(CustomSelect, {
          modelValue: 'standard',
          triggerTooltip: '命令权限：标准',
          options: [{ value: 'standard', text: '标准' }],
        }, {
          'selected-value': ({ displayValue }: { displayValue: string }) => h('svg', { class: 'level-icon', 'data-value': displayValue }),
        });
      },
    });
    app.mount(host);
    mountedSelects.push({ host, unmount: () => { app.unmount(); host.remove(); } });
    await flushRendering();

    const trigger = host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    expect(trigger.hasAttribute('title')).toBe(false);
    expect(trigger.getAttribute('data-linnya-tooltip')).toBe('命令权限：标准');
    expect(trigger.getAttribute('aria-label')).toBe('命令权限：标准');
    expect(trigger.querySelector('.selected-value')).toBeNull();
    expect(trigger.querySelector('.level-icon')?.getAttribute('data-value')).toBe('标准');
  });

  it('主菜单与子菜单共用标准菜单项合同并提交子项动作', async () => {
    const onSelect = vi.fn();
    const mounted = mountUnifiedActionMenu(onSelect);
    mountedSelects.push(mounted);

    const trigger = mounted.host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    trigger.click();
    await flushRendering();

    const parentOption = document.querySelector('.custom-select__options .select-option');
    if (!(parentOption instanceof HTMLButtonElement)) throw new Error('Parent option not found');
    expect(parentOption.getAttribute('role')).toBe('menuitem');
    expect(parentOption.querySelector('.contract-icon')).not.toBeNull();

    parentOption.dispatchEvent(new MouseEvent('mouseenter'));
    await flushRendering();
    await flushRendering();

    const childOption = document.body.querySelector('.custom-select__submenu .select-option');
    if (!(childOption instanceof HTMLButtonElement)) throw new Error('Child option not found');
    expect(childOption.getAttribute('role')).toBe('menuitem');
    expect(childOption.querySelector('.contract-icon')).not.toBeNull();

    childOption.click();
    expect(onSelect).toHaveBeenCalledWith('move-to-project:project-2');
  });

  it('用子项值展示触发器，并在菜单顶部渲染业务搜索区', async () => {
    const mounted = mountSearchableNestedSelect();
    mountedSelects.push(mounted);

    expect(mounted.host.querySelector('.selected-value')?.textContent).toBe('GPT-5.6');

    const trigger = mounted.host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    trigger.click();
    await flushRendering();

    expect(document.querySelector('.select-options-header .model-search')).not.toBeNull();
    expect(document.querySelector('.custom-select__options .select-option')?.classList)
      .toContain('linnya-ui-is-selected');
  });


  it.each([
    ['pointerdown', false],
    ['keydown', true],
  ] as const)('only keyboard input shows focus (last: %s)', async (input, visible) => {
    const mounted = mountCustomSelect();
    mountedSelects.push(mounted);
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');

    // 先按键再指针，模拟“按过键后右键”：只有最后一次输入决定是否显示。
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    window.dispatchEvent(new Event(input));
    const trigger = mounted.host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    trigger.click();
    await flushRendering();
    await flushRendering();

    const option = mounted.host.querySelector('.custom-select__options .select-option');
    expect(document.activeElement).toBe(option);
    expect(focus).toHaveBeenCalledWith({ focusVisible: visible });
    focus.mockRestore();
  });

  it.each([
    ['焦点在选项上', () => document.activeElement],
    ['焦点留在触发器上', () => document.querySelector('.select-trigger')],
  ] as const)('弹窗里菜单开着时按 Escape 只关菜单（%s）', async (_name, keyTarget) => {
    const closeModal = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () => h(Modal, { isVisible: true, onClose: closeModal }, {
        default: () => h(CustomSelect, {
          modelValue: 'a',
          options: [{ value: 'a', text: 'A' }, { value: 'b', text: 'B' }],
        }),
      }),
    });
    app.mount(host);
    mountedSelects.push({ host, unmount: () => { app.unmount(); host.remove(); } });
    const trigger = document.querySelector<HTMLButtonElement>('.select-trigger');
    const pressEscape = () => keyTarget()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

    trigger?.click();
    await flushRendering();
    await flushRendering();
    expect(trigger?.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('.custom-select__options')?.closest('[role="dialog"]')).toBeNull();

    pressEscape();
    await flushRendering();
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');
    expect(closeModal).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);

    pressEscape();
    expect(closeModal).toHaveBeenCalledOnce();
  });

  it('弹窗里默认挂到 body 的菜单选项可以点中，弹窗不会被当成点了外面而关闭', async () => {
    const closeModal = vi.fn();
    const value = ref<CustomSelectValue>('a');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () => h(Modal, { isVisible: true, onClose: closeModal }, {
        default: () => h(CustomSelect, {
          modelValue: value.value,
          options: [{ value: 'a', text: 'A' }, { value: 'b', text: 'B' }],
          'onUpdate:modelValue': (next: CustomSelectValue) => { value.value = next; },
        }),
      }),
    });
    app.mount(host);
    mountedSelects.push({ host, unmount: () => { app.unmount(); host.remove(); } });
    const trigger = document.querySelector<HTMLButtonElement>('.select-trigger');
    if (!trigger) throw new Error('CustomSelect trigger not found');
    trigger.click();
    await flushRendering();
    await flushRendering();

    const option = [...document.querySelectorAll<HTMLButtonElement>('button.select-option')]
      .find(candidate => candidate.textContent?.trim() === 'B');
    if (!option) throw new Error('Option B not found');
    expect(option.closest('[role="dialog"]')).toBeNull();
    option.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    option.click();
    await flushRendering();

    expect(value.value).toBe('b');
    expect(closeModal).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it('弹窗里挂到 body 的菜单按 Tab 关闭后，焦点按触发器位置移到弹窗内相邻控件', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () => h(Modal, { isVisible: true }, {
        default: () => h('div', [
          h('button', { id: 'before', type: 'button' }, '前'),
          h(CustomSelect, {
            modelValue: 'a',
            options: [{ value: 'a', text: 'A' }, { value: 'b', text: 'B' }],
          }),
          h('button', { id: 'after', type: 'button' }, '后'),
        ]),
      }),
    });
    app.mount(host);
    mountedSelects.push({ host, unmount: () => { app.unmount(); host.remove(); } });
    const trigger = document.querySelector<HTMLButtonElement>('.select-trigger');
    if (!trigger) throw new Error('CustomSelect trigger not found');

    const openMenu = async () => {
      trigger.click();
      await flushRendering();
      await flushRendering();
      expect(document.activeElement?.classList.contains('select-option')).toBe(true);
    };

    await openMenu();
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    await flushRendering();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement?.id).toBe('after');

    await openMenu();
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    await flushRendering();
    expect(document.activeElement?.id).toBe('before');
  });

  it('打开时只聚焦当前父项，右方向键才展开并聚焦已选子项', async () => {
    const mounted = mountCustomSelect();
    mountedSelects.push(mounted);

    const trigger = mounted.host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    trigger.click();
    await flushRendering();
    await flushRendering();

    const parentOption = document.querySelector('.custom-select__options .select-option');
    if (!(parentOption instanceof HTMLButtonElement)) throw new Error('Parent option not found');
    expect(document.activeElement).toBe(parentOption);
    expect(document.body.querySelector('.custom-select__submenu')).toBeNull();

    parentOption.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await flushRendering();

    const selectedChild = document.body.querySelector(
      '.custom-select__submenu .select-option.linnya-ui-is-selected',
    );
    if (!(selectedChild instanceof HTMLButtonElement)) throw new Error('Selected child not found');
    expect(selectedChild.getAttribute('aria-current')).toBe('true');
    expect(document.activeElement).toBe(selectedChild);
  });

  it('Enter 打开父项子菜单，不把 Provider 父项当成选择值', async () => {
    const mounted = mountSearchableNestedSelect();
    mountedSelects.push(mounted);

    const trigger = mounted.host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    trigger.click();
    await flushRendering();

    const provider = document.querySelector('.custom-select__options .select-option');
    if (!(provider instanceof HTMLButtonElement)) throw new Error('Provider option not found');
    provider.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    provider.click();
    await flushRendering();

    expect(document.body.querySelector('.custom-select__submenu')).not.toBeNull();
    expect(document.activeElement?.textContent).toContain('GPT-5.6');
  });

  it('支持 Provider → 模型 → 思考强度两级子菜单并提交叶子值', async () => {
    const onSelect = vi.fn();
    const mounted = mountDeeplyNestedSelect(onSelect);
    mountedSelects.push(mounted);

    const trigger = mounted.host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    expect(trigger.textContent).toContain('GPT-5.6 · 高');
    trigger.click();
    await flushRendering();

    const provider = document.querySelector('.custom-select__options .select-option');
    if (!(provider instanceof HTMLButtonElement)) throw new Error('Provider option not found');
    provider.dispatchEvent(new MouseEvent('mouseenter'));
    await flushRendering();
    await flushRendering();

    const modelOption = document.body.querySelector('.custom-select__submenu .select-option');
    if (!(modelOption instanceof HTMLButtonElement)) throw new Error('Model option not found');
    expect(modelOption.classList).toContain('linnya-ui-has-children');
    modelOption.dispatchEvent(new MouseEvent('mouseenter'));
    await flushRendering();
    await flushRendering();

    const effortOption = document.body.querySelector(
      '.custom-select__submenu--nested .select-option.linnya-ui-is-selected',
    );
    if (!(effortOption instanceof HTMLButtonElement)) throw new Error('Effort option not found');
    expect(effortOption.textContent).toContain('高');
    effortOption.click();

    expect(onSelect).toHaveBeenCalledWith('gpt-5.6::reasoning::high');
  });

  it('子菜单父项的箭头与主菜单同尺寸，不会撑开并挤掉模型名', async () => {
    const stylesheet = document.createElement('style');
    stylesheet.textContent = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../src/features/select-menu/styles/CustomSelect.css'),
      'utf8',
    );
    document.head.appendChild(stylesheet);
    const mounted = mountDeeplyNestedSelect(vi.fn());
    mountedSelects.push(mounted);

    try {
      const trigger = mounted.host.querySelector('.select-trigger');
      if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
      trigger.click();
      await flushRendering();

      const provider = document.querySelector('.custom-select__options .select-option');
      if (!(provider instanceof HTMLButtonElement)) throw new Error('Provider option not found');
      provider.dispatchEvent(new MouseEvent('mouseenter'));
      await flushRendering();
      await flushRendering();

      const arrows = [
        provider.querySelector('.option-arrow'),
        document.body.querySelector('.custom-select__submenu .select-option .option-arrow'),
      ];
      for (const arrow of arrows) {
        if (!(arrow instanceof SVGElement)) throw new Error('Option arrow not found');
        const { width, height, flexShrink } = getComputedStyle(arrow);
        expect({ width, height, flexShrink }).toEqual({
          width: '12px',
          height: '12px',
          flexShrink: '0',
        });
      }
    } finally {
      stylesheet.remove();
    }
  });

  it('右方向键逐级进入思考强度，左方向键返回模型', async () => {
    const mounted = mountDeeplyNestedSelect(vi.fn());
    mountedSelects.push(mounted);

    const trigger = mounted.host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    trigger.click();
    await flushRendering();

    const provider = document.querySelector('.custom-select__options .select-option');
    if (!(provider instanceof HTMLButtonElement)) throw new Error('Provider option not found');
    provider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await flushRendering();

    const modelOption = document.body.querySelector('.custom-select__submenu .select-option');
    if (!(modelOption instanceof HTMLButtonElement)) throw new Error('Model option not found');
    expect(document.activeElement).toBe(modelOption);
    modelOption.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await flushRendering();

    const selectedEffort = document.body.querySelector(
      '.custom-select__submenu--nested .select-option.linnya-ui-is-selected',
    );
    if (!(selectedEffort instanceof HTMLButtonElement)) throw new Error('Effort option not found');
    expect(document.activeElement).toBe(selectedEffort);

    selectedEffort.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    await flushRendering();
    expect(document.activeElement).toBe(modelOption);
    await flushRendering();
    expect(document.body.querySelector('.custom-select__submenu--nested')).toBeNull();
  });

  it('Teleport 子菜单层级高于 Settings 等外层浮层，而不是停在内部菜单层级', async () => {
    const mounted = mountCustomSelect();
    mounted.host.style.position = 'fixed';
    mounted.host.style.zIndex = '2000';
    mountedSelects.push(mounted);

    const trigger = mounted.host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    trigger.click();
    await flushRendering();

    const optionsPanel = mounted.host.querySelector('.custom-select__options');
    const parentOption = optionsPanel?.querySelector('.select-option');
    if (!(optionsPanel instanceof HTMLElement)) throw new Error('Options panel not found');
    if (!(parentOption instanceof HTMLButtonElement)) throw new Error('Parent option not found');
    // 复现 Settings：内部菜单 z=100，但更外层 Modal overlay z=2000。
    optionsPanel.style.position = 'absolute';
    optionsPanel.style.zIndex = '100';
    parentOption.dispatchEvent(new MouseEvent('mouseenter'));
    await flushRendering();
    await flushRendering();

    const submenu = document.body.querySelector('.custom-select__submenu');
    if (!(submenu instanceof HTMLElement)) throw new Error('Submenu not found');
    expect(submenu.style.zIndex).toBe('2001');
  });

  it('主菜单滚动后，子菜单顶部仍与当前父项对齐', async () => {
    const mounted = mountCustomSelect();
    mountedSelects.push(mounted);

    const trigger = mounted.host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    trigger.click();
    await flushRendering();

    const optionsPanel = mounted.host.querySelector('.custom-select__options');
    const parentOption = optionsPanel?.querySelector('.select-option');
    if (!(optionsPanel instanceof HTMLElement)) throw new Error('Options panel not found');
    if (!(parentOption instanceof HTMLButtonElement)) throw new Error('Parent option not found');

    // 菜单布局顶部为 100px，入场动画向上偏移 8px；父项在滚动 48px 后的可见顶部为 124px。
    optionsPanel.style.top = '100px';
    optionsPanel.scrollTop = 48;
    optionsPanel.getBoundingClientRect = () => ({
      top: 92,
      right: 300,
      bottom: 332,
      left: 100,
      width: 200,
      height: 240,
      x: 100,
      y: 92,
      toJSON: () => ({}),
    });
    parentOption.getBoundingClientRect = () => ({
      top: 124,
      right: 300,
      bottom: 156,
      left: 100,
      width: 200,
      height: 32,
      x: 100,
      y: 124,
      toJSON: () => ({}),
    });

    parentOption.dispatchEvent(new MouseEvent('mouseenter'));
    await flushRendering();
    await flushRendering();

    const submenu = document.body.querySelector('.custom-select__submenu');
    if (!(submenu instanceof HTMLElement)) throw new Error('Submenu not found');
    expect(submenu.style.top).toBe('132px');
  });

  it('底部父项下方空间不足时，子菜单底部与父项底部对齐', async () => {
    vi.stubGlobal('innerHeight', 500);
    const mounted = mountCustomSelect();
    mountedSelects.push(mounted);

    const trigger = mounted.host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    trigger.click();
    await flushRendering();

    const optionsPanel = mounted.host.querySelector('.custom-select__options');
    const parentOption = optionsPanel?.querySelector('.select-option');
    if (!(optionsPanel instanceof HTMLElement)) throw new Error('Options panel not found');
    if (!(parentOption instanceof HTMLButtonElement)) throw new Error('Parent option not found');

    optionsPanel.style.top = '200px';
    optionsPanel.getBoundingClientRect = () => ({
      top: 200,
      right: 300,
      bottom: 480,
      left: 100,
      width: 200,
      height: 280,
      x: 100,
      y: 200,
      toJSON: () => ({}),
    });
    parentOption.getBoundingClientRect = () => ({
      top: 440,
      right: 300,
      bottom: 472,
      left: 100,
      width: 200,
      height: 32,
      x: 100,
      y: 440,
      toJSON: () => ({}),
    });

    parentOption.dispatchEvent(new MouseEvent('mouseenter'));
    await flushRendering();
    await flushRendering();

    const submenu = document.body.querySelector('.custom-select__submenu');
    if (!(submenu instanceof HTMLElement)) throw new Error('Submenu not found');
    // jsdom 显式提供 200px 的受限面板测量高度：472 - 200 = 272。
    expect(submenu.style.top).toBe('272px');
  });

  it('顶部和底部对齐都会越界时，子菜单才围绕父项居中', async () => {
    vi.stubGlobal('innerHeight', 240);
    const mounted = mountCustomSelect();
    mountedSelects.push(mounted);

    const trigger = mounted.host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    trigger.click();
    await flushRendering();

    const optionsPanel = mounted.host.querySelector('.custom-select__options');
    const parentOption = optionsPanel?.querySelector('.select-option');
    if (!(optionsPanel instanceof HTMLElement)) throw new Error('Options panel not found');
    if (!(parentOption instanceof HTMLButtonElement)) throw new Error('Parent option not found');

    optionsPanel.style.top = '40px';
    optionsPanel.getBoundingClientRect = () => ({
      top: 40,
      right: 300,
      bottom: 200,
      left: 100,
      width: 200,
      height: 160,
      x: 100,
      y: 40,
      toJSON: () => ({}),
    });
    parentOption.getBoundingClientRect = () => ({
      top: 104,
      right: 300,
      bottom: 136,
      left: 100,
      width: 200,
      height: 32,
      x: 100,
      y: 104,
      toJSON: () => ({}),
    });

    parentOption.dispatchEvent(new MouseEvent('mouseenter'));
    await flushRendering();
    await flushRendering();

    const submenu = document.body.querySelector('.custom-select__submenu');
    if (!(submenu instanceof HTMLElement)) throw new Error('Submenu not found');
    // 父项中心 120px，受限子菜单半高 100px，因此 top 为 20px。
    expect(submenu.style.top).toBe('20px');
  });

  it('keepOpen 的子菜单项可连续勾选：菜单与焦点留在原处，勾选随新 options 刷新；普通项照常关闭', async ({ onTestFinished }) => {
    // 换选项后会把高亮项滚到看得见，jsdom 不实现滚动。
    const scrolledTo: (string | undefined)[] = [];
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value(this: HTMLElement) { scrolledTo.push(this.textContent?.trim()); },
    });
    onTestFinished(() => { Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView'); });
    const checked = ref<readonly string[]>([]);
    const onClose = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(CustomSelect, {
          modelValue: null,
          semanticRole: 'menu',
          enableKeyboardNav: true,
          options: [
            { value: 'edit', text: '编辑列' },
            {
              value: 'filter',
              text: '按此列筛选',
              children: [
                ...['a', 'b'].map(value => ({
                  value,
                  text: value,
                  toggle: true,
                  keepOpen: true,
                  selected: checked.value.includes(value),
                })),
                { value: 'clear', text: '清除', disabled: checked.value.length === 0 },
              ],
            },
          ],
          'onUpdate:modelValue': (value: CustomSelectValue) => {
            checked.value = value === 'clear' ? [] : [...checked.value, String(value)];
          },
          onClose,
        }),
    });
    app.mount(host);
    mountedSelects.push({
      host,
      unmount: () => {
        app.unmount();
        host.remove();
      },
    });

    host.querySelector<HTMLButtonElement>('.select-trigger')?.click();
    await flushRendering();
    const parent = document.querySelectorAll<HTMLButtonElement>('.custom-select__options .select-option')[1];
    if (!parent) throw new Error('Parent option not found');
    parent.dispatchEvent(new MouseEvent('mouseenter'));
    parent.click();
    await flushRendering();
    await flushRendering();
    const children = () =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('.custom-select__submenu .select-option'));
    const [first] = children();
    first?.focus();
    first?.click();
    await flushRendering();
    children()[1]?.click();
    await flushRendering();

    expect(checked.value).toEqual(['a', 'b']);
    expect(children().map(option => option.getAttribute('aria-checked'))).toEqual(['true', 'true', null]);
    expect(children()[0]).toBe(first);
    expect(document.activeElement).toBe(first);
    expect(parent.getAttribute('aria-expanded')).toBe('true');
    expect(parent.classList).toContain('linnya-ui-is-keyboard-selected');
    expect(new Set(scrolledTo)).toEqual(new Set(['按此列筛选']));
    expect(onClose).not.toHaveBeenCalled();

    children()[2]?.click();
    await flushRendering();
    expect(checked.value).toEqual([]);
    expect(document.querySelector('.custom-select__submenu:not(.submenu-fade-leave-active)')).toBeNull();
  });
});

describe('CustomSelect 选中项对勾', () => {
  async function openMenu(mounted: MountedCustomSelect): Promise<HTMLButtonElement[]> {
    const trigger = mounted.host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    trigger.click();
    await flushRendering();
    return Array.from(document.querySelectorAll<HTMLButtonElement>('.custom-select__options .select-option'));
  }

  it('开启后只有选中项显示对勾，其余项保留同样的空槽位', async () => {
    const mounted = mountLanguageSelect(true);
    mountedSelects.push(mounted);

    const [chinese, english] = await openMenu(mounted);
    if (!chinese || !english) throw new Error('Language options not found');

    expect(chinese.getAttribute('aria-selected')).toBe('true');
    expect(english.getAttribute('aria-selected')).toBe('false');
    const selectedSlot = chinese.querySelector('.option-check');
    const idleSlot = english.querySelector('.option-check');
    expect(selectedSlot?.getAttribute('aria-hidden')).toBe('true');
    expect(selectedSlot?.querySelector('svg[data-icon="checkmark"]')).not.toBeNull();
    expect(idleSlot?.getAttribute('aria-hidden')).toBe('true');
    expect(idleSlot?.querySelector('svg')).toBeNull();
    // 对勾位于标签之后，是选项主行的最后一个元素。
    expect(chinese.querySelector('.select-option__main')?.lastElementChild).toBe(selectedSlot);
  });

  it('选择另一项后对勾跟随选中项移动，选项总数与槽位不变', async () => {
    const onUpdate = vi.fn();
    const mounted = mountLanguageSelect(true, onUpdate);
    mountedSelects.push(mounted);

    const [, english] = await openMenu(mounted);
    english?.click();
    await flushRendering();
    expect(onUpdate).toHaveBeenCalledWith('en-US');

    const reopened = await openMenu(mounted);
    expect(reopened).toHaveLength(2);
    expect(reopened[0]?.querySelector('.option-check svg')).toBeNull();
    expect(reopened[1]?.querySelector('.option-check svg[data-icon="checkmark"]')).not.toBeNull();
    expect(reopened[1]?.getAttribute('aria-selected')).toBe('true');
  });

  it('默认关闭：菜单里没有对勾槽位，选中态仍由 aria-selected 与 linnya-ui-is-selected 表达', async () => {
    for (const flag of [undefined, false]) {
      const mounted = mountLanguageSelect(flag);
      mountedSelects.push(mounted);

      const [chinese] = await openMenu(mounted);
      expect(document.querySelector('.option-check')).toBeNull();
      expect(document.querySelector('svg[data-icon="checkmark"]')).toBeNull();
      expect(chinese?.classList).toContain('linnya-ui-is-selected');
      expect(chinese?.getAttribute('aria-selected')).toBe('true');

      mountedSelects.pop()?.unmount();
      await flushRendering();
    }
  });

  it('带子菜单的父项不占对勾槽位，子菜单里的叶子项沿用同一开关', async () => {
    const mounted = mountCheckmarkSubmenuSelect();
    mountedSelects.push(mounted);

    const [provider, local] = await openMenu(mounted);
    if (!provider || !local) throw new Error('Menu options not found');
    expect(provider.classList).toContain('linnya-ui-has-children');
    expect(provider.querySelector('.option-check')).toBeNull();
    expect(local.querySelector('.option-check')).not.toBeNull();
    expect(local.querySelector('.option-check svg')).toBeNull();

    provider.dispatchEvent(new MouseEvent('mouseenter'));
    await flushRendering();
    await flushRendering();

    const children = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('.custom-select__submenu .select-option'),
    );
    expect(children).toHaveLength(2);
    expect(children[0]?.querySelector('.option-check svg[data-icon="checkmark"]')).not.toBeNull();
    expect(children[1]?.querySelector('.option-check')).not.toBeNull();
    expect(children[1]?.querySelector('.option-check svg')).toBeNull();
  });
});

describe('CustomSelect 开关项', () => {
  function mountToggleMenu(wrapOn: boolean): MountedCustomSelect {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render() {
        return h(CustomSelect, {
          modelValue: null,
          semanticRole: 'menu',
          options: [
            { value: 'wrap', text: '自动换行', toggle: true, selected: wrapOn },
            { value: 'edit', text: '编辑列' },
          ],
        });
      },
    });
    app.mount(host);
    return {
      host,
      unmount: () => {
        app.unmount();
        host.remove();
      },
    };
  }

  async function openMenu(mounted: MountedCustomSelect): Promise<HTMLButtonElement[]> {
    const trigger = mounted.host.querySelector('.select-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    trigger.click();
    await flushRendering();
    return Array.from(document.querySelectorAll<HTMLButtonElement>('.custom-select__options .select-option'));
  }

  it('开关项按 menuitemcheckbox 暴露开关状态，开着时打勾但不算“当前项”，菜单不开对勾也有槽位', async () => {
    for (const on of [true, false]) {
      const mounted = mountToggleMenu(on);
      mountedSelects.push(mounted);
      const [wrap, edit] = await openMenu(mounted);
      if (!wrap || !edit) throw new Error('Menu options not found');

      expect(wrap.getAttribute('role')).toBe('menuitemcheckbox');
      expect(wrap.getAttribute('aria-checked')).toBe(String(on));
      expect(wrap.hasAttribute('aria-current')).toBe(false);
      expect(wrap.classList).toContain('linnya-ui-is-toggle');
      expect(wrap.querySelector('.option-check')).not.toBeNull();
      expect(wrap.querySelector('.option-check svg[data-icon="checkmark"]') !== null).toBe(on);
      // 普通动作项不受影响：仍是 menuitem，菜单没开对勾时没有槽位。
      expect(edit.getAttribute('role')).toBe('menuitem');
      expect(edit.hasAttribute('aria-checked')).toBe(false);
      expect(edit.querySelector('.option-check')).toBeNull();

      mountedSelects.pop()?.unmount();
      await flushRendering();
    }
  });
});

describe('CustomSelect 触发器箭头间距', () => {
  const srcRoot = join(dirname(fileURLToPath(import.meta.url)), '../src');
  const MIN_TEXT_ARROW_GAP_PX = 8;

  function ruleDeclarations(css: string, selector: string): Map<string, string> {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
    try {
      const rule = Array.from(style.sheet?.cssRules ?? []).find(
        (candidate): candidate is CSSStyleRule =>
          candidate instanceof CSSStyleRule && candidate.selectorText === selector,
      );
      if (!rule) throw new Error(`CSS rule not found: ${selector}`);
      return new Map(Array.from(rule.style, name => [name, rule.style.getPropertyValue(name)]));
    } finally {
      style.remove();
    }
  }

  /** 只支持本组件间距用到的 px、var() 与加法 calc()，遇到其他写法直接失败而不是猜。 */
  function toPx(value: string, variables: ReadonlyMap<string, string>): number {
    const substituted = value.replace(/var\((--[\w-]+)\)/gu, (_match, name: string) => {
      const resolved = variables.get(name);
      if (resolved === undefined) throw new Error(`Unknown custom property: ${name}`);
      return `(${resolved})`;
    });
    if (substituted.includes('var(')) return toPx(substituted, variables);
    const sum = substituted.replace(/calc|[()]/gu, '');
    if (!/^\s*\d+(?:\.\d+)?px(?:\s*\+\s*\d+(?:\.\d+)?px)*\s*$/u.test(sum)) {
      throw new Error(`Unsupported length expression: ${value}`);
    }
    return sum.split('+').reduce((total, part) => total + Number.parseFloat(part), 0);
  }

  function splitBoxShorthand(value: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let current = '';
    for (const character of value) {
      if (character === '(') depth += 1;
      if (character === ')') depth -= 1;
      if (/\s/u.test(character) && depth === 0) {
        if (current) parts.push(current);
        current = '';
      } else {
        current += character;
      }
    }
    if (current) parts.push(current);
    return parts;
  }

  it('默认触发器为箭头预留的右侧空间，比箭头自身占用的宽度多出一段文字间隙', () => {
    const selectCss = readFileSync(join(srcRoot, 'features/select-menu/styles/CustomSelect.css'), 'utf8');
    const geometryCss = readFileSync(join(srcRoot, 'styles/tokens/geometry.css'), 'utf8');
    const variables = new Map<string, string>([
      ...ruleDeclarations(geometryCss, ':root'),
      ...ruleDeclarations(selectCss, '.custom-select'),
    ]);
    const trigger = ruleDeclarations(selectCss, '.custom-select .select-trigger');
    const arrow = ruleDeclarations(selectCss, '.custom-select .arrow-icon');

    const [, paddingRight] = splitBoxShorthand(trigger.get('padding') ?? '');
    const arrowEnd = toPx(arrow.get('right') ?? '', variables) + toPx(arrow.get('width') ?? '', variables);
    const reservedForArrow = toPx(paddingRight ?? '', variables);

    expect(reservedForArrow - arrowEnd).toBeGreaterThanOrEqual(MIN_TEXT_ARROW_GAP_PX);
  });

  it('样式规则对应的 DOM 结构存在：箭头是触发器的直接子元素', () => {
    const mounted = mountCustomSelect();
    mountedSelects.push(mounted);

    expect(mounted.host.querySelector('.custom-select > .select-trigger > .arrow-icon')).not.toBeNull();
  });
});

describe('手动模式菜单的点击外部关闭', () => {
  // 右键菜单、行内“更多”一类用法：父组件在用户按下时决定打开，菜单在这次点击还没结束时就挂载，
  // 这次点击随后冒泡到 document。真实浏览器里两次监听之间会清空微任务，这里按同样的先后顺序派发。
  function mountRowMenu(): MountedCustomSelect & { readonly row: HTMLElement; readonly open: () => Promise<void> } {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const isOpen = ref(false);
    const app = createApp({
      setup() {
        return () => h('div', [
          h('div', { class: 'menu-row' }, '计划.md'),
          isOpen.value
            ? h(CustomSelect, {
              modelValue: null,
              manualMode: true,
              parentIsOpen: true,
              semanticRole: 'menu',
              options: [{ value: 'rename', text: '重命名' }],
              onClose: () => {
                isOpen.value = false;
              },
            })
            : null,
        ]);
      },
    });
    app.mount(host);
    const row = host.querySelector('.menu-row');
    if (!(row instanceof HTMLElement)) throw new Error('menu row not found');
    return {
      host,
      row,
      open: async () => {
        isOpen.value = true;
        await flushRendering();
      },
      unmount: () => { app.unmount(); host.remove(); },
    };
  }

  it.each([
    ['鼠标按下', () => new PointerEvent('pointerdown', { bubbles: true })],
    ['回车', () => new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })],
  ] as const)('%s打开菜单的那次点击不会把它关掉，之后点外面才关闭', async (_name, press) => {
    const mounted = mountRowMenu();
    mountedSelects.push(mounted);

    mounted.row.dispatchEvent(press());
    await mounted.open();
    // 打开菜单的那次点击在菜单挂载之后才到达 document；松手多晚都一样，不靠计时。
    mounted.row.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flushRendering();
    expect(mounted.host.querySelector('button.select-option')).not.toBeNull();

    mounted.row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    mounted.row.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flushRendering();
    expect(mounted.host.querySelector('button.select-option')).toBeNull();
  });

  it('右键打开的菜单不会被打开它的那次右键关掉；在别处右键时收起，即使那里拦下了事件', async () => {
    const mounted = mountRowMenu();
    mountedSelects.push(mounted);
    const elsewhere = document.createElement('div');
    elsewhere.addEventListener('contextmenu', event => event.stopPropagation());
    document.body.appendChild(elsewhere);
    const rightPress = (): PointerEvent => new PointerEvent('pointerdown', { bubbles: true, button: 2 });
    const rightClick = (): MouseEvent => new MouseEvent('contextmenu', { bubbles: true, button: 2 });

    // 菜单由行上的 contextmenu 处理打开，这次右键的捕获阶段在菜单挂载前就已经过去。
    mounted.row.dispatchEvent(rightPress());
    mounted.row.addEventListener('contextmenu', () => { void mounted.open(); }, { once: true });
    mounted.row.dispatchEvent(rightClick());
    await flushRendering();
    const option = mounted.host.querySelector('button.select-option');
    expect(option).not.toBeNull();

    option?.dispatchEvent(rightPress());
    option?.dispatchEvent(rightClick());
    await flushRendering();
    expect(mounted.host.querySelector('button.select-option')).not.toBeNull();

    elsewhere.dispatchEvent(rightPress());
    elsewhere.dispatchEvent(rightClick());
    await flushRendering();
    expect(mounted.host.querySelector('button.select-option')).toBeNull();
    elsewhere.remove();
  });
});

describe('CustomSelect 收起后的焦点归还', () => {
  interface MountedRenameMenu extends MountedCustomSelect {
    readonly trigger: HTMLButtonElement;
    readonly commitRename: ReturnType<typeof vi.fn>;
  }

  // 与项目概览“更多”菜单、文件树 More 菜单同一种用法：外部按钮触发、父组件控制显隐并带退场过渡，
  // 选中“重命名”时父组件挂出改名框（默认挂载即聚焦、失焦即提交）。退场期间面板还在、焦点仍停在
  // 淡出的选项上，归还判断不能把它当成“焦点已移走”。
  function mountRenameMenu(): MountedRenameMenu {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const triggerRef = ref<HTMLElement | null>(null);
    const open = ref(true);
    const renaming = ref(false);
    const commitRename = vi.fn();
    const app = createApp({
      setup() {
        return () => h('div', [
          h('button', { ref: triggerRef, type: 'button', class: 'rename-menu-trigger' }, '更多'),
          renaming.value
            ? h(InlineTextInput, { modelValue: '旧名称', onCommit: commitRename })
            : null,
          h(Transition, { name: 'rename-menu-fade' }, () => (open.value
            ? h(CustomSelect, {
              modelValue: null,
              manualMode: true,
              parentIsOpen: true,
              semanticRole: 'menu',
              externalTriggerRef: triggerRef,
              options: [{ value: 'rename', text: '重命名' }, { value: 'pin', text: '置顶' }],
              'onUpdate:modelValue': (value: CustomSelectValue) => {
                open.value = false;
                if (value === 'rename') renaming.value = true;
              },
              onClose: () => {
                open.value = false;
              },
            })
            : null)),
        ]);
      },
    });
    app.mount(host);
    const trigger = host.querySelector('.rename-menu-trigger');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('menu trigger not found');
    return { host, trigger, commitRename, unmount: () => { app.unmount(); host.remove(); } };
  }

  function menuOption(host: HTMLElement, text: string): HTMLButtonElement {
    const option = [...host.querySelectorAll<HTMLButtonElement>('button.select-option')]
      .find(button => button.textContent?.includes(text));
    if (!option) throw new Error(`menu option not found: ${text}`);
    return option;
  }

  // 手动模式在下一个宏任务才收起菜单并归还焦点，断言要等它跑完。
  async function settleDeferredClose(): Promise<void> {
    await flushRendering();
    await new Promise(resolve => setTimeout(resolve, 0));
    await flushRendering();
  }

  it('选中“重命名”后焦点留在改名框，不会被还给触发器而立刻提交', async () => {
    const mounted = mountRenameMenu();
    mountedSelects.push(mounted);
    await flushRendering();

    const rename = menuOption(mounted.host, '重命名');
    rename.focus();
    rename.click();
    await settleDeferredClose();

    const input = mounted.host.querySelector('input');
    expect(input).not.toBeNull();
    expect(document.activeElement).toBe(input);
    expect(mounted.host.querySelector('button.select-option')).toBeNull();
    expect(mounted.commitRename).not.toHaveBeenCalled();
  });

  it.each([
    ['选中不移动焦点的动作', (option: HTMLButtonElement) => option.click()],
    ['按 Escape 收起', (option: HTMLButtonElement) => option.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )],
  ] as const)('%s时焦点回到触发器', async (_name, act) => {
    const mounted = mountRenameMenu();
    mountedSelects.push(mounted);
    await flushRendering();
    // Vue 的事件包装会跳过“事件时间不晚于监听器挂载时间”的冒泡（按毫秒比）：选项上的 keydown 先记下时间，
    // 面板上的 Escape 处理若与挂载同一毫秒就被跳过，菜单不关。真实按键不会落在挂载的同一毫秒，这里等过这一毫秒。
    await new Promise(resolve => setTimeout(resolve, 2));

    const pin = menuOption(mounted.host, '置顶');
    pin.focus();
    act(pin);
    await settleDeferredClose();

    expect(mounted.host.querySelector('button.select-option')).toBeNull();
    expect(document.activeElement).toBe(mounted.trigger);
  });

  it('未传 title 时不输出浏览器原生 title，但仍保留无障碍名称', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () => h(CustomSelect, {
        modelValue: 'a',
        options: [{ value: 'a', text: '进度' }],
        triggerAriaLabel: '分列字段: 进度',
      }),
    });
    app.mount(host);
    mountedSelects.push({ unmount: () => { app.unmount(); host.remove(); } });
    await flushRendering();

    const trigger = host.querySelector<HTMLButtonElement>('.select-trigger');
    expect(trigger?.getAttribute('aria-label')).toBe('分列字段: 进度');
    expect(trigger?.getAttribute('title')).toBeNull();
  });
});

describe('CustomSelect 搜索', () => {
  // jsdom 不实现滚动；高亮项滚到可见属于浏览器行为，这里只验证选择与焦点。
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  });
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  });

  const COLUMN_TYPE_OPTIONS = [
    { isGroup: true, label: '基础' },
    { value: 'text', text: '文字', keywords: ['Text'] },
    { value: 'number', text: '数字', keywords: ['Number'] },
    { value: 'email', text: '邮箱', keywords: ['Email'] },
    { isGroup: true, label: '选项' },
    { value: 'select', text: '单选', keywords: ['Single select'] },
    { value: 'multi_select', text: '多选', keywords: ['Multi select'] },
    { value: 'status', text: '状态', keywords: ['Status'] },
  ];

  function mountSearchableSelect(onUpdate: (value: CustomSelectValue) => void = () => undefined) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const value = ref<CustomSelectValue>('number');
    const app = createApp({
      render: () => h(CustomSelect, {
        modelValue: value.value,
        options: COLUMN_TYPE_OPTIONS,
        searchable: true,
        searchPlaceholder: '搜索列类型',
        usePortalToBody: true,
        triggerAriaLabel: '列类型',
        'onUpdate:modelValue': (next: CustomSelectValue) => {
          value.value = next;
          onUpdate(next);
        },
      }),
    });
    app.mount(host);
    const mounted = { host, unmount: () => { app.unmount(); host.remove(); } };
    mountedSelects.push(mounted);
    return mounted;
  }

  function trigger(host: HTMLElement): HTMLButtonElement {
    const found = host.querySelector('.select-trigger');
    if (!(found instanceof HTMLButtonElement)) throw new Error('CustomSelect trigger not found');
    return found;
  }

  function searchInput(): HTMLInputElement {
    const found = document.querySelector('input[placeholder="搜索列类型"]');
    if (!(found instanceof HTMLInputElement)) throw new Error('搜索框未出现');
    return found;
  }

  function visibleLabels(): string[] {
    return Array.from(document.querySelectorAll('.custom-select__options .select-option'))
      .map(option => option.textContent?.trim() ?? '');
  }

  async function open(host: HTMLElement): Promise<void> {
    trigger(host).click();
    await flushRendering();
    await flushRendering();
  }

  async function type(text: string): Promise<void> {
    const input = searchInput();
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await flushRendering();
  }

  function press(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    searchInput().dispatchEvent(event);
    return event;
  }

  it('打开后焦点进搜索框并高亮当前值；按英文名筛出命中项和所属分组，方向键移动高亮，回车选中并把焦点还给触发器', async () => {
    const onUpdate = vi.fn();
    const { host } = mountSearchableSelect(onUpdate);
    await open(host);

    const input = searchInput();
    expect(document.activeElement).toBe(input);
    const highlighted = document.querySelector('.select-option.linnya-ui-is-keyboard-selected');
    expect(highlighted?.textContent?.trim()).toBe('数字');
    expect(input.getAttribute('aria-activedescendant')).toBe(highlighted?.id);

    await type('select');
    expect(visibleLabels()).toEqual(['单选', '多选']);
    expect(Array.from(document.querySelectorAll('.custom-select__options [role="presentation"]'))
      .map(title => title.textContent?.trim())).toEqual(['选项']);
    expect(document.querySelector('.select-option.linnya-ui-is-keyboard-selected')?.textContent?.trim()).toBe('单选');

    press('ArrowDown');
    await flushRendering();
    expect(document.querySelector('.select-option.linnya-ui-is-keyboard-selected')?.textContent?.trim()).toBe('多选');
    expect(document.activeElement).toBe(input);

    press('Enter');
    await flushRendering();
    expect(onUpdate).toHaveBeenCalledWith('multi_select');
    expect(trigger(host).getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger(host));
  });

  it('按拼音筛选分组菜单，保留原顺序，也能同时匹配中文名和英文关键词', async () => {
    const onUpdate = vi.fn();
    const { host } = mountSearchableSelect(onUpdate);
    await open(host);
    await type('dx');
    // 拼音读音表在打开带搜索的菜单时才开始加载；输入早于加载完成时，结果在加载完成后自动补上。
    await vi.waitFor(() => expect(visibleLabels()).toEqual(['单选', '多选']));
    await type('yx');
    expect(visibleLabels()).toEqual(['邮箱']);
    expect(Array.from(document.querySelectorAll('.custom-select__options [role="presentation"]'))
      .map(title => title.textContent?.trim())).toEqual(['基础']);
    await type('ｅｍａｉｌ yx');
    press('Enter');
    await flushRendering();
    expect(onUpdate).toHaveBeenCalledWith('email');
  });

  it('输入法组字时回车不选中；没有命中项时显示提示，回车不会冒泡去提交外层', async () => {
    const onUpdate = vi.fn();
    const outerEnter = vi.fn();
    const { host } = mountSearchableSelect(onUpdate);
    document.addEventListener('keydown', outerEnter);
    try {
      await open(host);

      press('Enter', { isComposing: true });
      await flushRendering();
      expect(onUpdate).not.toHaveBeenCalled();
      expect(trigger(host).getAttribute('aria-expanded')).toBe('true');

      await type('zzz');
      expect(visibleLabels()).toEqual([]);
      expect(document.querySelector('.select-options-empty')?.textContent?.trim()).toBe('没有匹配项');
      const enter = press('Enter');
      await flushRendering();
      expect(enter.defaultPrevented).toBe(true);
      expect(onUpdate).not.toHaveBeenCalled();
      // 组字时的回车属于输入法，照常冒泡；没有命中项时的回车被菜单吞掉。
      expect(outerEnter).not.toHaveBeenCalledWith(enter);
    } finally {
      document.removeEventListener('keydown', outerEnter);
    }
  });

  it('Esc 关闭菜单；再次打开时搜索词清空、列表完整', async () => {
    const { host } = mountSearchableSelect();
    await open(host);
    await type('单');
    expect(visibleLabels()).toEqual(['单选']);

    press('Escape');
    await flushRendering();
    expect(trigger(host).getAttribute('aria-expanded')).toBe('false');

    await open(host);
    expect(searchInput().value).toBe('');
    expect(visibleLabels()).toEqual(['文字', '数字', '邮箱', '单选', '多选', '状态']);
  });

  it('搜索框不在选项列表里：列表单独承担 listbox 语义', async () => {
    const { host } = mountSearchableSelect();
    await open(host);

    const panel = document.querySelector('.custom-select__options');
    const listbox = document.querySelector('[role="listbox"]');
    expect(panel?.getAttribute('role')).toBeNull();
    expect(listbox?.getAttribute('aria-label')).toBe('列类型');
    expect(listbox?.contains(searchInput())).toBe(false);
    expect(searchInput().getAttribute('aria-controls')).toBe(listbox?.id);
  });
});

describe('CustomSelect 选项图标', () => {
  it('选项来自响应式状态时，渲染图标不产生 Vue 告警', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const Icon = { render: () => h('svg', { class: 'reactive-option-icon' }) };
    const options = ref([{ value: 'a', text: '标题', iconComponent: Icon, rightIconComponent: Icon }]);
    const warnings: string[] = [];
    const app = createApp({
      render: () => h(CustomSelect, { modelValue: null, semanticRole: 'menu', options: options.value }),
    });
    app.config.warnHandler = message => warnings.push(message);
    app.mount(host);
    host.querySelector<HTMLElement>('[aria-expanded]')?.click();
    await nextTick();
    await nextTick();

    expect(document.querySelectorAll('.reactive-option-icon')).toHaveLength(2);
    expect(warnings).toEqual([]);
    app.unmount();
    host.remove();
  });
});

describe('CustomSelect 键盘高亮与鼠标', () => {
  // 方向键会把高亮项滚到看得见，jsdom 不实现滚动。
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  });
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  });

  const LABELS = ['一级标题', '二级标题', '三级标题', '引用块'];

  /** 编辑器候选那样的菜单：焦点不在菜单里，按键由外面转交。 */
  async function openCandidates() {
    const labels = ref(LABELS);
    const onSelect = vi.fn();
    const menu = ref<{ onKeyDown(input: { event: KeyboardEvent }): boolean } | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      setup: () => () => h(CustomSelect<string>, {
        ref: menu,
        manualMode: true,
        autoFocusOption: false,
        enableKeyboardNav: true,
        options: labels.value.map(text => ({ value: text, text })),
        onSelect,
      }),
    });
    app.mount(host);
    await flushRendering();
    const row = (label: string): HTMLElement => {
      const found = [...host.querySelectorAll<HTMLElement>('.select-option')].find(item => item.textContent?.trim() === label);
      if (!found) throw new Error(`没有候选 ${label}`);
      return found;
    };
    return {
      labels, onSelect, row,
      highlighted: () => host.querySelector('.linnya-ui-is-keyboard-selected')?.textContent?.trim(),
      async press(key: string) {
        menu.value?.onKeyDown({ event: new KeyboardEvent('keydown', { key }) });
        await flushRendering();
      },
      unmount() { app.unmount(); host.remove(); },
    };
  }

  /** 指针停着、它下面换成了这一项：Chromium 只补发 mouseover 和 mouseenter，没有 mousemove。 */
  async function slideUnderRestingPointer(row: HTMLElement) {
    row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    row.dispatchEvent(new MouseEvent('mouseenter'));
    await flushRendering();
  }

  async function movePointerOnto(row: HTMLElement) {
    await slideUnderRestingPointer(row);
    row.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    await flushRendering();
  }

  it('菜单开在停着的鼠标下面：高亮仍是第一项，直接回车选中第一项', async () => {
    const menu = await openCandidates();
    await slideUnderRestingPointer(menu.row('三级标题'));
    expect(menu.highlighted()).toBe('一级标题');
    await menu.press('Enter');
    expect(menu.onSelect).toHaveBeenCalledWith('一级标题');
    menu.unmount();
  });

  it('方向键让列表从停着的鼠标下面滑过：高亮留在键盘选的那一项', async () => {
    const menu = await openCandidates();
    await menu.press('ArrowDown');
    await slideUnderRestingPointer(menu.row('引用块'));
    expect(menu.highlighted()).toBe('二级标题');
    await menu.press('ArrowDown');
    expect(menu.highlighted()).toBe('三级标题');
    menu.unmount();
  });

  it('候选刷新后停着的鼠标下面换了一项：高亮是新列表的第一项', async () => {
    const menu = await openCandidates();
    menu.labels.value = ['引用块', '四级标题'];
    await flushRendering();
    await slideUnderRestingPointer(menu.row('四级标题'));
    expect(menu.highlighted()).toBe('引用块');
    menu.unmount();
  });

  it('先移到后面再筛选：高亮回到第一项，并滚到看得见', async () => {
    const scrolledTo: (string | undefined)[] = [];
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value(this: HTMLElement) { scrolledTo.push(this.textContent?.trim()); },
    });
    const menu = await openCandidates();
    await menu.press('ArrowUp');
    expect(scrolledTo[scrolledTo.length - 1]).toBe('引用块');
    menu.labels.value = ['二级标题', '三级标题', '引用块'];
    await flushRendering();
    expect(menu.highlighted()).toBe('二级标题');
    expect(scrolledTo[scrolledTo.length - 1]).toBe('二级标题');
    menu.unmount();
  });

  it('鼠标真的移动时高亮立刻跟上；按过方向键后在同一项里再动一下也跟回来', async () => {
    const menu = await openCandidates();
    await movePointerOnto(menu.row('三级标题'));
    expect(menu.highlighted()).toBe('三级标题');
    await menu.press('ArrowDown');
    expect(menu.highlighted()).toBe('引用块');
    menu.row('三级标题').dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    await flushRendering();
    expect(menu.highlighted()).toBe('三级标题');
    await menu.press('Enter');
    expect(menu.onSelect).toHaveBeenCalledWith('三级标题');
    menu.unmount();
  });

  it('Tab 选中当前高亮项；输入法组字期间忽略方向键、Enter 与 Tab', async () => {
    const onSelect = vi.fn();
    const menu = ref<{ onKeyDown(input: { event: KeyboardEvent }): boolean } | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      setup: () => () => h(CustomSelect<string>, {
        ref: menu,
        manualMode: true,
        autoFocusOption: false,
        enableKeyboardNav: true,
        options: LABELS.map(text => ({ value: text, text })),
        onSelect,
      }),
    });
    app.mount(host);
    await flushRendering();

    const composingEnter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
    Object.defineProperty(composingEnter, 'isComposing', { value: true });
    expect(menu.value?.onKeyDown({ event: composingEnter })).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();

    expect(menu.value?.onKeyDown({ event: new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }) })).toBe(true);
    await flushRendering();
    expect(menu.value?.onKeyDown({ event: new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }) })).toBe(true);
    await flushRendering();
    expect(onSelect).toHaveBeenCalledWith('二级标题');
    app.unmount();
    host.remove();
  });

  it('右方向键打开子菜单并用方向键/回车选择，左方向键退回主列表，普通项返回 false', async () => {
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(40, 40, 180, 32));
    const onSelect = vi.fn();
    const menu = ref<{ onKeyDown(input: { event: KeyboardEvent }): boolean } | null>(null);
    const options = [
      { value: 'first', text: '审稿' },
      {
        value: 'other',
        text: '其他项目的 Agent',
        children: [
          { isGroup: true, label: '品牌白皮书' },
          { value: 'contract', text: '合同' },
          { value: 'competitor', text: '竞品跟踪' },
        ],
      },
    ];
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      setup: () => () => h(CustomSelect<string>, {
        ref: menu,
        manualMode: true,
        enableKeyboardNav: true,
        autoFocusOption: false,
        modelValue: null,
        onSelect,
        options,
      }),
    });
    app.mount(host);
    await flushRendering();

    try {
      const press = async (key: string) => {
        const event = new KeyboardEvent('keydown', { key, cancelable: true });
        const handled = menu.value?.onKeyDown({ event }) ?? false;
        await flushRendering();
        return handled;
      };

      // 普通项按右方向键不拦截，留给编辑器移动光标
      expect(await press('ArrowRight')).toBe(false);

      // 移到子菜单项并按右方向键展开
      expect(await press('ArrowDown')).toBe(true);
      expect(await press('ArrowRight')).toBe(true);
      expect(host.querySelector('.select-submenu')).not.toBeNull();

      // 左方向键收起子菜单，回到主列表（Vue transition 退场中或已卸载）
      expect(await press('ArrowLeft')).toBe(true);
      const leavingSubmenu = host.querySelector('.select-submenu');
      expect(leavingSubmenu === null || leavingSubmenu.classList.contains('submenu-fade-leave-active')).toBe(true);

      // 再次展开并选择子菜单第二项
      expect(await press('ArrowRight')).toBe(true);
      expect(await press('ArrowDown')).toBe(true);
      expect(await press('Enter')).toBe(true);
      expect(onSelect).toHaveBeenCalledWith('competitor');
    } finally {
      rectSpy.mockRestore();
      app.unmount();
      host.remove();
    }
  });
});

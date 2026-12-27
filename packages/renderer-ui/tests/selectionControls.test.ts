// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import { CustomCheckbox, CustomRadio, CustomSelect, Switch, TagChip } from '@linnya/renderer-ui';

interface MountedSwitch {
  input: HTMLInputElement;
  emitted: boolean[];
  unmount: () => void;
}

function mountSwitch(options: {
  modelValue: boolean;
  disabled?: boolean;
  ariaLabel?: string;
}): MountedSwitch {
  const host = document.createElement('div');
  document.body.appendChild(host);

  const emitted: boolean[] = [];
  const app = createApp({
    render() {
      return h(Switch, {
        modelValue: options.modelValue,
        disabled: options.disabled,
        ariaLabel: options.ariaLabel ?? '测试开关',
        'onUpdate:modelValue': (value: boolean) => {
          emitted.push(value);
        },
      });
    },
  });

  app.mount(host);

  const input = host.querySelector('input');
  if (!(input instanceof HTMLInputElement)) {
    throw new Error('Switch input not found');
  }

  return {
    input,
    emitted,
    unmount: () => {
      app.unmount();
      host.remove();
    },
  };
}

const mountedSwitches: MountedSwitch[] = [];

afterEach(() => {
  while (mountedSwitches.length > 0) {
    mountedSwitches.pop()?.unmount();
  }
});

describe('Switch', () => {
  it('reflects the checked state and accessible label', () => {
    const mounted = mountSwitch({ modelValue: true, ariaLabel: '启用插件' });
    mountedSwitches.push(mounted);

    expect(mounted.input.checked).toBe(true);
    expect(mounted.input.getAttribute('aria-label')).toBe('启用插件');
  });

  it('emits the next checked value when toggled', async () => {
    const mounted = mountSwitch({ modelValue: false });
    mountedSwitches.push(mounted);

    mounted.input.click();
    await nextTick();

    expect(mounted.emitted).toEqual([true]);
  });

  it('does not emit when disabled', async () => {
    const mounted = mountSwitch({ modelValue: false, disabled: true });
    mountedSwitches.push(mounted);

    mounted.input.click();
    await nextTick();

    expect(mounted.input.disabled).toBe(true);
    expect(mounted.emitted).toEqual([]);
  });
});

describe('隐藏输入框的定位', () => {
  // 隐藏输入框若以外层页面定位，会撑出滚动区；点开关或 Tab 到开关时，浏览器会滚动整页去找它。
  it.each([
    ['Switch', 'Switch.css', () => h(Switch, { modelValue: false, ariaLabel: '启用' })],
    ['CustomRadio', 'CustomRadio.css', () => h(CustomRadio, { modelValue: '', value: 'a', name: 'position-test' })],
    ['CustomCheckbox', 'CustomCheckbox.css', () => h(CustomCheckbox, { modelValue: false })],
  ])('%s 的输入框以控件自身为定位参照', (_name, file, render) => {
    const stylesheet = document.createElement('style');
    stylesheet.textContent = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../src/features/selection/styles', file),
      'utf8',
    );
    const host = document.createElement('div');
    document.head.appendChild(stylesheet);
    document.body.appendChild(host);
    const app = createApp({ render });
    app.mount(host);

    const input = host.querySelector('input');
    const control = input?.closest('label');
    expect(input && getComputedStyle(input).position).toBe('absolute');
    expect(control && getComputedStyle(control).position).toBe('relative');

    app.unmount();
    host.remove();
    stylesheet.remove();
  });
});

describe('selection classNames', () => {
  it('把业务 class 投影到 TagChip 的明确节点', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () => h(TagChip, {
        label: '标签',
        closable: true,
        classNames: {
          root: 'consumer-chip',
          label: 'consumer-chip-label',
          closeButton: 'consumer-chip-close',
        },
      }),
    });
    app.mount(host);

    expect(host.querySelector('.consumer-chip')).not.toBeNull();
    expect(host.querySelector('.consumer-chip-label')?.textContent).toBe('标签');
    expect(host.querySelector('.consumer-chip-close')).toBeInstanceOf(HTMLButtonElement);

    app.unmount();
    host.remove();
  });

  it('把业务 class 投影到复选与单选控件的明确节点', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () => h('div', [
        h(CustomCheckbox, {
          modelValue: false,
          classNames: {
            item: 'consumer-checkbox-item',
            indicator: 'consumer-checkbox-indicator',
          },
        }),
        h(CustomRadio, {
          modelValue: 'a',
          value: 'a',
          name: 'selection-test',
          classNames: {
            root: 'consumer-radio',
            indicator: 'consumer-radio-indicator',
          },
        }),
      ]),
    });
    app.mount(host);

    expect(host.querySelector('.consumer-checkbox-item')).not.toBeNull();
    expect(host.querySelector('.consumer-checkbox-indicator')).not.toBeNull();
    expect(host.querySelector('.consumer-radio')).not.toBeNull();
    expect(host.querySelector('.consumer-radio-indicator')).not.toBeNull();

    app.unmount();
    host.remove();
  });
});

describe('CustomSelect arrow', () => {
  function renderSelect(props: Record<string, unknown>): { host: HTMLElement; unmount: () => void } {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({ render: () => h(CustomSelect, { modelValue: 'a', options: [{ value: 'a', text: 'A' }], ...props }) });
    app.mount(host);
    return { host, unmount: () => { app.unmount(); host.remove(); } };
  }

  it('shows the default arrow and drops it with hideArrow', () => {
    const shown = renderSelect({});
    expect(shown.host.querySelector('.arrow-icon')).not.toBeNull();
    shown.unmount();
    const hidden = renderSelect({ hideArrow: true });
    expect(hidden.host.querySelector('.select-trigger')).not.toBeNull();
    expect(hidden.host.querySelector('.arrow-icon')).toBeNull();
    hidden.unmount();
  });
});

// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { createApp, createVNode, h, nextTick, ref, Teleport } from 'vue';
import { BaseDropdown } from '../src';

interface MountedDropdown {
  readonly host: HTMLElement;
  readonly unmount: () => void;
}

function mountDropdown(): MountedDropdown {
  const host = document.createElement('div');
  document.body.appendChild(host);

  const app = createApp({
    setup() {
      const panelRef = ref<HTMLElement | null>(null);
      return () => h(BaseDropdown, { externalContentRef: panelRef.value }, {
        trigger: ({ toggle, isOpen }: {
          readonly toggle: (event?: Event) => void;
          readonly isOpen: boolean;
        }) => h('button', {
          type: 'button',
          'data-testid': 'trigger',
          'aria-expanded': String(isOpen),
          onClick: toggle,
        }, 'open'),
        content: ({ isOpen }: { readonly isOpen: boolean }) => createVNode(Teleport, { to: 'body' }, [
          isOpen
            ? h('button', {
              ref: panelRef,
              type: 'button',
              'data-testid': 'panel',
            }, 'panel')
            : null,
        ]),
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

const mountedDropdowns: MountedDropdown[] = [];

afterEach(() => {
  while (mountedDropdowns.length > 0) mountedDropdowns.pop()?.unmount();
});

describe('BaseDropdown 弹出菜单交互', () => {
  it('Teleport 面板内点击保持打开，点击外部关闭', async () => {
    const mounted = mountDropdown();
    mountedDropdowns.push(mounted);
    const trigger = mounted.host.querySelector('[data-testid="trigger"]');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('trigger not found');

    trigger.click();
    await nextTick();
    const panel = document.body.querySelector('[data-testid="panel"]');
    if (!(panel instanceof HTMLButtonElement)) throw new Error('panel not found');

    panel.click();
    await nextTick();
    expect(document.body.querySelector('[data-testid="panel"]')).toBe(panel);

    // 真实点击总是先按下再松开；只有菜单出现后开始的按压才算点了外面。
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    document.body.click();
    await nextTick();
    expect(document.body.querySelector('[data-testid="panel"]')).toBeNull();
  });

  it('面板里被点的按钮在点击处理中被换掉时，不当成点了外面', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      setup() {
        const isEditing = ref(false);
        const closed = ref(false);
        return () => h(BaseDropdown, {
          manualMode: true,
          isOpen: !closed.value,
          onClose: () => { closed.value = true; },
        }, {
          content: () => (closed.value ? null : h('div', { 'data-testid': 'panel' }, [
            // 点“编辑”后同一位置换成输入框：被点的按钮在 click 冒泡到 document 前已离开 DOM。
            isEditing.value
              ? h('textarea', { 'data-testid': 'editor' })
              : h('button', {
                type: 'button',
                'data-testid': 'edit',
                onClick: (event: MouseEvent) => {
                  isEditing.value = true;
                  // 真实点击在处理函数返回后先跑 Vue 更新、再冒泡到 document；测试里同步拿掉按钮来复现这个先后。
                  if (event.currentTarget instanceof HTMLElement) event.currentTarget.remove();
                },
              }, 'edit'),
          ])),
        });
      },
    });
    app.mount(host);
    mountedDropdowns.push({ host, unmount: () => { app.unmount(); host.remove(); } });
    await nextTick();

    const edit = host.querySelector('[data-testid="edit"]');
    if (!(edit instanceof HTMLButtonElement)) throw new Error('edit button not found');
    edit.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    edit.click();
    await nextTick();

    expect(host.querySelector('[data-testid="editor"]')).toBeInstanceOf(HTMLTextAreaElement);
    expect(host.querySelector('[data-testid="panel"]')).not.toBeNull();
  });

  it('Escape 关闭并把焦点还给打开菜单的触发器', async () => {
    const mounted = mountDropdown();
    mountedDropdowns.push(mounted);
    const trigger = mounted.host.querySelector('[data-testid="trigger"]');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('trigger not found');

    trigger.focus();
    trigger.click();
    await nextTick();
    const panel = document.body.querySelector('[data-testid="panel"]');
    if (!(panel instanceof HTMLButtonElement)) throw new Error('panel not found');
    panel.focus();

    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await nextTick();
    await nextTick();

    expect(document.body.querySelector('[data-testid="panel"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

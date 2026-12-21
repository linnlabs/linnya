// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';
import { Modal, useModalPresence } from '@linnya/renderer-ui';

const mountedApps: Array<{ readonly app: App; readonly host: HTMLDivElement }> = [];

function mountModal(render: () => ReturnType<typeof h>): void {
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({ render });
  app.mount(host);
  mountedApps.push({ app, host });
}

afterEach(() => {
  while (mountedApps.length > 0) {
    const mounted = mountedApps.pop();
    mounted?.app.unmount();
    mounted?.host.remove();
  }
  document.body.querySelectorAll('.modal-overlay').forEach(overlay => overlay.remove());
});

describe('Modal', () => {
  it('默认由内容区滚动，动态正文增长时 footer 仍位于滚动区之外', async () => {
    const items = ref(['第一项']);
    mountModal(() => h(
      Modal,
      { isVisible: true, title: '动态表单' },
      {
        default: () => h('ul', items.value.map(item => h('li', { key: item }, item))),
        footer: () => h('button', { type: 'button' }, '保存'),
      }
    ));
    await nextTick();

    const content = document.body.querySelector<HTMLElement>('.modal-content');
    const footerButton = document.body.querySelector<HTMLButtonElement>('.modal-footer button');
    expect(content?.classList.contains('modal-content--content')).toBe(true);
    expect(footerButton?.textContent).toBe('保存');
    expect(content?.contains(footerButton ?? null)).toBe(false);

    items.value = Array.from({ length: 40 }, (_, index) => `动态项 ${index + 1}`);
    await nextTick();
    expect(content?.querySelectorAll('li')).toHaveLength(40);
  });

  it('internal 模式只提供受约束空间，由业务列表承担滚动', async () => {
    mountModal(() => h(
      Modal,
      {
        isVisible: true,
        title: '任务日志',
        height: '640px',
        scrollMode: 'internal',
      },
      {
        'title-extra': () => h('span', { 'data-log-source': 'readonly' }, '只读'),
        'header-actions': () => h('button', { type: 'button', 'data-log-refresh': '' }, '刷新'),
        default: () => h('div', { class: 'business-log-scroll-owner' }, '日志内容'),
      }
    ));
    await nextTick();

    const content = document.body.querySelector<HTMLElement>('.modal-content');
    const container = document.body.querySelector<HTMLElement>('.modal-container');
    const heading = document.body.querySelector<HTMLElement>('.modal-heading');
    expect(heading?.querySelector('h2')?.textContent).toBe('任务日志');
    expect(heading?.querySelector('[data-log-source]')?.textContent).toBe('只读');
    // 操作在标题行里、标题之外，Tab 顺序先到操作再到关闭。
    expect([...document.body.querySelectorAll('.modal-header button')].map(button => button.hasAttribute('data-log-refresh')))
      .toEqual([true, false]);
    expect(heading?.querySelector('[data-log-refresh]')).toBeNull();
    expect(document.body.querySelectorAll('.modal-header .modal-close')).toHaveLength(1);
    expect(content?.classList.contains('modal-content--internal')).toBe(true);
    expect(content?.classList.contains('modal-content--content')).toBe(false);
    expect(content?.querySelector('.business-log-scroll-owner')).not.toBeNull();
    expect(container?.style.height).toBe('640px');
    expect(container?.style.maxHeight).toContain('100dvh');
  });

  it('严格遵守遮罩与 Escape 两个关闭开关', async () => {
    let closeCount = 0;
    mountModal(() => h(Modal, {
      isVisible: true,
      closeOnOverlayClick: false,
      closeOnEsc: false,
      onClose: () => { closeCount += 1; },
    }));
    await nextTick();

    const overlay = document.body.querySelector<HTMLElement>('.modal-overlay');
    // 真实点击先按下再松开；只派发 click 不足以证明开关生效。
    overlay?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    overlay?.click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(closeCount).toBe(0);

    document.body.querySelector<HTMLButtonElement>('.modal-close')?.click();
    expect(closeCount).toBe(1);
  });

  it('挂载时已可见也播放进场；隐藏后等离场结束才发出 after-leave', async () => {
    const visible = ref(true);
    let afterLeave = 0;
    mountModal(() => h(Modal, { isVisible: visible.value, title: '进出场', onAfterLeave: () => { afterLeave += 1; } }, {
      default: () => h('p', '内容'),
    }));
    await nextTick();
    expect(document.body.querySelector('.modal-overlay')?.classList.contains('app-modal-fade-enter-active')).toBe(true);

    visible.value = false;
    await nextTick();
    expect(document.body.querySelector('.modal-overlay')?.classList.contains('app-modal-fade-leave-active')).toBe(true);
    expect(afterLeave).toBe(0);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(afterLeave).toBe(1);
    expect(document.body.querySelector('.modal-overlay')).toBeNull();
  });
});

describe('useModalPresence', () => {
  it('来源变空后保留最后的值到离场结束；离场途中重新打开换成新值', () => {
    const source = ref<string | null>('第一份');
    let presence: ReturnType<typeof useModalPresence<string>> | undefined;
    mountModal(() => {
      presence ??= useModalPresence(source);
      return h('div');
    });
    if (!presence) throw new Error('not mounted');
    expect(presence.visible.value).toBe(true);
    source.value = null;
    expect(presence.visible.value).toBe(false);
    expect(presence.retained.value).toBe('第一份');
    source.value = '第二份';
    presence.onAfterLeave();
    expect(presence.retained.value).toBe('第二份');
    source.value = null;
    presence.onAfterLeave();
    expect(presence.retained.value).toBeNull();
  });
});

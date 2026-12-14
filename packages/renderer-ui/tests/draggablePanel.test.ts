// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';
import { DraggablePanel, nextFrame } from '@linnya/renderer-ui';

const mountedApps: Array<{ readonly app: App; readonly host: HTMLDivElement }> = [];
const extraElements: HTMLElement[] = [];
const restorers: Array<() => void> = [];
let closeCount = 0;

function stubPanelLayoutSize(panelWidth: number, panelHeight: number): void {
  const originalOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
  const originalOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');

  // jsdom 不会实际排版，这里按 DOM 显示态返回固定测量宽高，模拟浏览器排版后的真实面板尺寸。
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get() {
      if (this instanceof HTMLElement && this.classList.contains('draggable-panel')) {
        return this.style.display === 'none' ? 0 : panelWidth;
      }
      return originalOffsetWidth?.get ? originalOffsetWidth.get.call(this) : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get() {
      if (this instanceof HTMLElement && this.classList.contains('draggable-panel')) {
        return this.style.display === 'none' ? 0 : panelHeight;
      }
      return originalOffsetHeight?.get ? originalOffsetHeight.get.call(this) : 0;
    },
  });

  restorers.push(() => {
    if (originalOffsetWidth) {
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', originalOffsetWidth);
    } else {
      delete (HTMLElement.prototype as { offsetWidth?: number }).offsetWidth;
    }
    if (originalOffsetHeight) {
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalOffsetHeight);
    } else {
      delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
    }
  });
}

function mountPanel(props: Record<string, unknown> = {}): HTMLDivElement {
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({
    render: () => h(
      DraggablePanel,
      {
        visible: true,
        width: '400px',
        height: '300px',
        onClose: () => { closeCount += 1; },
        ...props,
      },
      {
        title: () => '面板标题',
        default: () => h('div', '面板内容'),
      },
    ),
  });
  app.mount(host);
  mountedApps.push({ app, host });
  return host;
}

beforeEach(() => {
  closeCount = 0;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1_000 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
});

afterEach(() => {
  while (mountedApps.length > 0) {
    const mounted = mountedApps.pop();
    mounted?.app.unmount();
    mounted?.host.remove();
  }
  while (extraElements.length > 0) {
    extraElements.pop()?.remove();
  }
  while (restorers.length > 0) {
    restorers.pop()?.();
  }
});

describe('DraggablePanel', () => {
  it('保留初始位置、slot、关闭事件、原生属性与公开节点 class 扩展', async () => {
    const host = mountPanel({
      'data-mm-interactive': 'true',
      classNames: {
        header: 'business-panel-header',
        title: 'business-panel-title',
        closeButton: 'business-panel-close',
        body: 'business-panel-body',
      },
    });
    await nextTick();

    const panel = host.querySelector<HTMLElement>('.draggable-panel');
    expect(panel?.style.left).toBe('300px');
    expect(panel?.style.top).toBe('250px');
    expect(panel?.getAttribute('data-mm-interactive')).toBe('true');
    expect(panel?.querySelector('.business-panel-header')).not.toBeNull();
    expect(panel?.querySelector('.business-panel-title')?.textContent).toBe('面板标题');
    expect(panel?.querySelector('.business-panel-body')?.textContent).toBe('面板内容');
    expect(panel?.querySelectorAll('.resize-handle')).toHaveLength(2);

    panel?.querySelector<HTMLButtonElement>('.business-panel-close')?.click();
    expect(closeCount).toBe(1);
  });

  it('拖拽时阻止宿主收到起手事件，并把面板约束在视口内', async () => {
    const host = mountPanel();
    await nextTick();
    const panel = host.querySelector<HTMLElement>('.draggable-panel');
    const header = host.querySelector<HTMLElement>('.panel-header');
    let hostMouseDownCount = 0;
    host.addEventListener('mousedown', () => { hostMouseDownCount += 1; });

    header?.dispatchEvent(new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      clientX: 350,
      clientY: 275,
    }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: -100, clientY: -100 }));
    document.dispatchEvent(new MouseEvent('mouseup'));
    await nextTick();

    expect(hostMouseDownCount).toBe(0);
    expect(panel?.style.left).toBe('0px');
    expect(panel?.style.top).toBe('0px');
  });

  it('只渲染左右宽度手柄，固定高度也没有纵向与角落手柄', async () => {
    const host = mountPanel({ height: 'auto' });
    await nextTick();
    const panel = host.querySelector<HTMLElement>('.draggable-panel');

    expect(panel?.style.height).toBe('auto');
    expect(panel?.querySelector('.resize-e')).not.toBeNull();
    expect(panel?.querySelector('.resize-w')).not.toBeNull();
    expect(panel?.querySelector('.resize-n')).toBeNull();
    expect(panel?.querySelector('.resize-s')).toBeNull();
    expect(panel?.querySelector('.resize-se')).toBeNull();

    const fixedHost = mountPanel({ height: '300px' });
    await nextTick();
    const fixedPanel = fixedHost.querySelectorAll<HTMLElement>('.draggable-panel');
    const last = fixedPanel[fixedPanel.length - 1];
    expect(last?.querySelector('.resize-n')).toBeNull();
    expect(last?.querySelector('.resize-s')).toBeNull();
    expect(last?.querySelector('.resize-nw')).toBeNull();
  });

  it('auto 宽度时不渲染宽度手柄', async () => {
    const host = mountPanel({ width: 'auto', height: 'auto' });
    await nextTick();
    expect(host.querySelector('.draggable-panel .resize-handle')).toBeNull();
  });

  it('首次以 visible=true 挂载且 width=auto、top-right 定位时，按真实宽度放进窗口内不越界', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1400 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
    const shell = document.createElement('div');
    shell.className = 'test-editor-shell';
    shell.getBoundingClientRect = () => ({
      x: 256,
      y: 44,
      left: 256,
      top: 44,
      width: 1144,
      height: 856,
      right: 1400,
      bottom: 900,
      toJSON: () => ({}),
    });
    document.body.append(shell);
    extraElements.push(shell);

    stubPanelLayoutSize(417, 160);
    const host = mountPanel({
      visible: true,
      width: 'auto',
      height: 'auto',
      containerSelector: '.test-editor-shell',
      initialPosition: 'top-right',
      positionOffset: { top: 16, right: 24 },
    });
    await nextTick();
    await nextFrame();
    await nextTick();

    const panel = host.querySelector<HTMLElement>('.draggable-panel');
    const left = Number.parseFloat(panel?.style.left ?? 'NaN');
    const top = Number.parseFloat(panel?.style.top ?? 'NaN');
    expect(left).toBe(959);
    expect(left + 417).toBeLessThanOrEqual(1400);
    expect(top).toBe(60);
  });

  it('首次以 visible=true 挂载且 height=auto、center 定位时，按真实高度居中并留在容器内', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    stubPanelLayoutSize(520, 500);

    const host = mountPanel({
      visible: true,
      width: '520px',
      height: 'auto',
      initialPosition: 'center',
    });
    await nextTick();
    await nextFrame();
    await nextTick();

    const panel = host.querySelector<HTMLElement>('.draggable-panel');
    expect(panel?.style.left).toBe('340px');
    expect(panel?.style.top).toBe('150px');
  });

  it('自适应面板重新打开时按排版后的真实宽度定位，且立即隐藏后不再被旧帧覆盖', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1400 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
    let currentWidth = 417;
    const originalOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
    const originalOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get() {
        if (this instanceof HTMLElement && this.classList.contains('draggable-panel')) {
          return this.style.display === 'none' ? 0 : currentWidth;
        }
        return originalOffsetWidth?.get ? originalOffsetWidth.get.call(this) : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get() {
        if (this instanceof HTMLElement && this.classList.contains('draggable-panel')) {
          return this.style.display === 'none' ? 0 : 160;
        }
        return originalOffsetHeight?.get ? originalOffsetHeight.get.call(this) : 0;
      },
    });
    restorers.push(() => {
      if (originalOffsetWidth) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', originalOffsetWidth);
      else delete (HTMLElement.prototype as { offsetWidth?: number }).offsetWidth;
      if (originalOffsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalOffsetHeight);
      else delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
    });

    const visible = ref(false);
    const host = document.createElement('div');
    document.body.append(host);
    const app = createApp({
      render: () => h(
        DraggablePanel,
        {
          visible: visible.value,
          width: 'auto',
          height: 'auto',
          initialPosition: 'top-right',
          positionOffset: { top: 16, right: 24 },
        },
        {
          title: () => '查找和替换',
          default: () => h('div', '面板内容'),
        },
      ),
    });
    app.mount(host);
    mountedApps.push({ app, host });

    visible.value = true;
    await nextTick();
    await nextFrame();
    await nextTick();

    const panel = host.querySelector<HTMLElement>('.draggable-panel');
    expect(Number.parseFloat(panel?.style.left ?? 'NaN')).toBe(959);

    // 再次切换显示后立刻关闭，待执行的帧回调必须被取消，不能用隐藏态的回退宽度覆盖已算好的坐标。
    visible.value = false;
    await nextTick();
    currentWidth = 500;
    visible.value = true;
    await nextTick();
    const leftBeforeHide = Number.parseFloat(panel?.style.left ?? 'NaN');
    visible.value = false;
    await nextTick();
    currentWidth = 240;
    await nextFrame();
    await nextTick();
    expect(Number.parseFloat(panel?.style.left ?? 'NaN')).toBe(leftBeforeHide);
  });
});

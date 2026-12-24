// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, type App } from 'vue';
import { useGlobalKeyboardShortcuts } from './useGlobalKeyboardShortcuts';

const mocks = vi.hoisted(() => ({
  showPanel: vi.fn(),
  requestSave: vi.fn(async (_reason?: string) => undefined),
  showNotification: vi.fn(),
  isModalOverlayOpen: vi.fn(() => false),
  hasOpenFile: true,
  isDirty: false,
  isSaving: false,
}));

vi.mock('@linnya/renderer-ui', () => ({
  isModalOverlayOpen: () => mocks.isModalOverlayOpen(),
}));

vi.mock('@/shared/stores/ui', () => ({
  useUIStore: () => ({
    getEditor: () => ({
      storage: {
        findReplaceStore: {
          showPanel: mocks.showPanel,
        },
      },
    }),
  }),
}));

vi.mock('@/app/active-document', () => ({
  useFileStore: () => ({
    get hasOpenFile() {
      return mocks.hasOpenFile;
    },
    get isDirty() {
      return mocks.isDirty;
    },
    get isSaving() {
      return mocks.isSaving;
    },
  }),
}));

vi.mock('@/app/notification', () => ({
  useNotificationStore: () => ({
    show: mocks.showNotification,
  }),
}));

vi.mock('@/domains/workspace/services/file-manager/index', () => ({
  requestSave: (reason?: string) => mocks.requestSave(reason),
}));

vi.mock('@/app/layout/composables/useLayoutLocalization', () => ({
  useLayoutLocalization: () => ({
    layoutMessage: (key: string) => key,
  }),
}));

const cleanups: Array<() => void> = [];
const originalUserAgentDescriptor = Object.getOwnPropertyDescriptor(navigator, 'userAgent');

function setNavigatorUserAgent(userAgent: string): void {
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value: userAgent,
  });
}

function mountGlobalShortcuts(): void {
  const host = document.createElement('div');
  document.body.append(host);
  const Host = defineComponent({
    setup() {
      useGlobalKeyboardShortcuts();
      return () => h('div');
    },
  });
  const app: App = createApp(Host);
  app.mount(host);
  cleanups.push(() => {
    app.unmount();
    host.remove();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isModalOverlayOpen.mockReturnValue(false);
  mocks.hasOpenFile = true;
  mocks.isDirty = false;
  mocks.isSaving = false;
  setNavigatorUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)');
});

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
  if (originalUserAgentDescriptor) {
    Object.defineProperty(navigator, 'userAgent', originalUserAgentDescriptor);
  } else {
    delete (navigator as unknown as Record<string, unknown>).userAgent;
  }
});

describe('useGlobalKeyboardShortcuts', () => {
  it('焦点不在正文且开启大写锁定时，⌘F 与 Ctrl+F 仍能打开查找面板', () => {
    mountGlobalShortcuts();

    const sidebarButton = document.createElement('button');
    document.body.append(sidebarButton);
    cleanups.push(() => sidebarButton.remove());
    sidebarButton.focus();

    // Mac 上大写锁定开启时，按下 ⌘F 会产生大写 event.key = 'F'。
    const macCapsEvent = new KeyboardEvent('keydown', {
      key: 'F',
      code: 'KeyF',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(macCapsEvent);

    expect(macCapsEvent.defaultPrevented).toBe(true);
    expect(mocks.showPanel).toHaveBeenCalledTimes(1);

    // 非 Mac 平台上大写锁定开启时，按下 Ctrl+F 同样产生大写 event.key = 'F'。
    setNavigatorUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
    const winCapsEvent = new KeyboardEvent('keydown', {
      key: 'F',
      code: 'KeyF',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(winCapsEvent);

    expect(winCapsEvent.defaultPrevented).toBe(true);
    expect(mocks.showPanel).toHaveBeenCalledTimes(2);

    // 未开启大写锁定时，常规小写事件保持正常触发。
    setNavigatorUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)');
    const normalMacEvent = new KeyboardEvent('keydown', {
      key: 'f',
      code: 'KeyF',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(normalMacEvent);
    expect(normalMacEvent.defaultPrevented).toBe(true);
    expect(mocks.showPanel).toHaveBeenCalledTimes(3);
  });

  it('开启大写锁定时，⌘S 与 Ctrl+S 仍能触发手动保存', async () => {
    mountGlobalShortcuts();

    const macSaveEvent = new KeyboardEvent('keydown', {
      key: 'S',
      code: 'KeyS',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(macSaveEvent);
    await Promise.resolve();

    expect(macSaveEvent.defaultPrevented).toBe(true);
    expect(mocks.requestSave).toHaveBeenCalledWith('manual');

    setNavigatorUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
    const winSaveEvent = new KeyboardEvent('keydown', {
      key: 'S',
      code: 'KeyS',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(winSaveEvent);
    await Promise.resolve();

    expect(winSaveEvent.defaultPrevented).toBe(true);
    expect(mocks.requestSave).toHaveBeenCalledTimes(2);
  });

  it('带有 Shift、Alt 或额外修饰键的组合不会误触发查找或保存', () => {
    mountGlobalShortcuts();

    const ignoredEvents = [
      new KeyboardEvent('keydown', { key: 'F', code: 'KeyF', metaKey: true, shiftKey: true, cancelable: true }),
      new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', metaKey: true, altKey: true, cancelable: true }),
      new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', metaKey: true, ctrlKey: true, cancelable: true }),
      new KeyboardEvent('keydown', { key: 'S', code: 'KeyS', metaKey: true, shiftKey: true, cancelable: true }),
      new KeyboardEvent('keydown', { key: 's', code: 'KeyS', metaKey: true, altKey: true, cancelable: true }),
    ];

    for (const event of ignoredEvents) {
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }

    expect(mocks.showPanel).not.toHaveBeenCalled();
    expect(mocks.requestSave).not.toHaveBeenCalled();
  });

  it('焦点位于编辑器外部输入框或存在模态弹窗时，大写锁定 ⌘F 不会误打开编辑器查找', () => {
    mountGlobalShortcuts();

    const externalInput = document.createElement('input');
    document.body.append(externalInput);
    cleanups.push(() => externalInput.remove());
    externalInput.focus();

    const inputEvent = new KeyboardEvent('keydown', {
      key: 'F',
      code: 'KeyF',
      metaKey: true,
      cancelable: true,
    });
    window.dispatchEvent(inputEvent);
    expect(mocks.showPanel).not.toHaveBeenCalled();

    externalInput.blur();
    mocks.isModalOverlayOpen.mockReturnValue(true);
    const modalEvent = new KeyboardEvent('keydown', {
      key: 'F',
      code: 'KeyF',
      metaKey: true,
      cancelable: true,
    });
    window.dispatchEvent(modalEvent);
    expect(mocks.showPanel).not.toHaveBeenCalled();
  });

  it('弹窗打开时按 ⌘S，不保存背后的文档，也不提示没有打开的文件', async () => {
    mountGlobalShortcuts();
    mocks.isModalOverlayOpen.mockReturnValue(true);

    const withDocument = new KeyboardEvent('keydown', { key: 's', code: 'KeyS', metaKey: true, cancelable: true });
    window.dispatchEvent(withDocument);
    mocks.hasOpenFile = false;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', metaKey: true, cancelable: true }));
    await Promise.resolve();

    // 仍要拦下浏览器自带的“存储网页”。
    expect(withDocument.defaultPrevented).toBe(true);
    expect(mocks.requestSave).not.toHaveBeenCalled();
    expect(mocks.showNotification).not.toHaveBeenCalled();
  });
});

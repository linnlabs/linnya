// @vitest-environment jsdom

import { createApp, nextTick, type App } from 'vue';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  setSettings: vi.fn(),
}));

vi.mock('../../../ui/useSettingsLocalization', () => ({
  useSettingsLocalization: () => ({
    settingsMessage: (key: string) => key,
  }),
}));

import ConversationTab from '../../../ui/tabs/ConversationTab.vue';

let app: App | null = null;
let host: HTMLDivElement | null = null;

async function flushUi(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await nextTick();
}

function mountConversationTab(): HTMLDivElement {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(ConversationTab);
  app.use(createPinia());
  app.mount(host);
  return host;
}

function findNotificationSwitch(container: HTMLElement): HTMLInputElement {
  const target = container.querySelector<HTMLInputElement>(
    'input[type="checkbox"][aria-label="settings.conversation.notifications.label"]',
  );
  if (!target) throw new Error('notification switch not found');
  return target;
}

beforeEach(() => {
  mocks.getSettings.mockReset();
  mocks.setSettings.mockReset();
  Object.defineProperty(window, 'electronAPI', {
    value: {
      conversationAttention: {
        getSettings: mocks.getSettings,
        setSettings: mocks.setSettings,
        reportVisibility: vi.fn(),
        onNotify: vi.fn(() => () => undefined),
      },
    },
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  app?.unmount();
  app = null;
  host?.remove();
  host = null;
});

describe('ConversationTab attention notification setting', () => {
  it('挂载后读取真实开关状态，切换时写入后台；写入失败保留原值并提示错误', async () => {
    mocks.getSettings.mockResolvedValueOnce({ enabled: true });
    mocks.setSettings.mockResolvedValueOnce({ enabled: false });

    const container = mountConversationTab();
    await flushUi();

    const toggle = findNotificationSwitch(container);
    expect(toggle.checked).toBe(true);

    toggle.click();
    await flushUi();
    expect(mocks.setSettings).toHaveBeenCalledWith({ enabled: false });
    expect(toggle.checked).toBe(false);

    // 下一次保存失败：保持 false，并显示错误提示。
    mocks.setSettings.mockRejectedValueOnce(new Error('disk full'));
    toggle.click();
    await flushUi();
    expect(mocks.setSettings).toHaveBeenLastCalledWith({ enabled: true });
    expect(toggle.checked).toBe(false);
    expect(container.textContent).toContain('settings.conversation.notifications.saveFailed');
  });

  it('后台不可读时展示不可用状态而不假装可切换', async () => {
    mocks.getSettings.mockRejectedValueOnce(new Error('backend down'));

    const container = mountConversationTab();
    await flushUi();

    expect(container.textContent).toContain('settings.conversation.notifications.unavailable');
    expect(
      container.querySelector('input[type="checkbox"][aria-label="settings.conversation.notifications.label"]'),
    ).toBeNull();
  });
});

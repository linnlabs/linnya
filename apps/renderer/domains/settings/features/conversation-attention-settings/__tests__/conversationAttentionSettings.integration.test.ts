// @vitest-environment jsdom

import { createApp, nextTick, type App } from 'vue';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  setSettings: vi.fn(),
  getRevisions: vi.fn(),
  setRevisions: vi.fn(),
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

function findSwitch(container: HTMLElement, label: string): HTMLInputElement {
  const target = container.querySelector<HTMLInputElement>(`input[type="checkbox"][aria-label="${label}"]`);
  if (!target) throw new Error(`switch not found: ${label}`);
  return target;
}
const findNotificationSwitch = (container: HTMLElement) => findSwitch(container, 'settings.conversation.notifications.label');
const findAutoAcceptSwitch = (container: HTMLElement) => findSwitch(container, 'settings.conversation.revisions.autoAccept');

beforeEach(() => {
  mocks.getSettings.mockReset();
  mocks.setSettings.mockReset();
  mocks.getRevisions.mockReset().mockResolvedValue({ mode: 'review' });
  mocks.setRevisions.mockReset();
  Object.defineProperty(window, 'electronAPI', {
    value: {
      markdownRevisionSettings: {
        getSettings: mocks.getRevisions,
        setSettings: mocks.setRevisions,
      },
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

describe('ConversationTab Markdown 改动修订', () => {
  it('读取已保存的自动接受设置，关闭后再次打开时保存失败会恢复原状态', async () => {
    mocks.getSettings.mockResolvedValueOnce({ enabled: true });
    mocks.getRevisions.mockResolvedValueOnce({ mode: 'auto_accept' });
    const container = mountConversationTab();
    await flushUi();
    const autoAccept = findAutoAcceptSwitch(container);
    expect(autoAccept.checked).toBe(true);

    mocks.setRevisions.mockResolvedValueOnce({ mode: 'review' });
    autoAccept.click();
    await flushUi();
    expect(mocks.setRevisions).toHaveBeenCalledWith({ mode: 'review' });
    expect(autoAccept.checked).toBe(false);

    mocks.setRevisions.mockRejectedValueOnce(new Error('disk full'));
    autoAccept.click();
    await flushUi();
    expect(mocks.setRevisions).toHaveBeenLastCalledWith({ mode: 'auto_accept' });
    expect(autoAccept.checked).toBe(false);
    expect(container.textContent).toContain('settings.conversation.revisions.saveFailed');
    expect(findNotificationSwitch(container).checked).toBe(true);
  });

  it('无法读取修订设置时不展示虚假的默认状态，通知仍可用', async () => {
    mocks.getSettings.mockResolvedValueOnce({ enabled: true });
    mocks.getRevisions.mockRejectedValueOnce(new Error('read failed'));
    const container = mountConversationTab();
    await flushUi();
    expect(() => findAutoAcceptSwitch(container)).toThrow('switch not found');
    expect(findNotificationSwitch(container).disabled).toBe(false);
  });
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

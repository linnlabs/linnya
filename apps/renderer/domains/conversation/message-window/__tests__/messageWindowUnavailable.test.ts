// @vitest-environment jsdom
import { createApp } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearLocalizationRegistryForTest, registerMessageCatalogs } from '@app/localization';
import { CONVERSATION_MESSAGE_CATALOG } from '../../definitions/conversationMessageCatalog';
import MessageWindowUnavailable from '../ui/MessageWindowUnavailable.vue';

describe('MessageWindowUnavailable', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    registerMessageCatalogs(CONVERSATION_MESSAGE_CATALOG);
  });
  afterEach(() => {
    clearLocalizationRegistryForTest();
  });

  it('说明这段对话的历史无法显示，以及下次启动会再试', () => {
    const container = document.createElement('div');
    const app = createApp(MessageWindowUnavailable);
    app.mount(container);

    const root = container.querySelector('.message-window-unavailable');
    expect(root?.getAttribute('role')).toBe('status');
    expect(root?.querySelector('.message-window-unavailable__title')?.textContent?.trim())
      .toBe('这段对话的历史记录无法显示');
    expect(root?.querySelector('.message-window-unavailable__description')?.textContent?.trim())
      .toBe('下次启动 Linnya 时会自动再试一次。');
    app.unmount();
  });
});

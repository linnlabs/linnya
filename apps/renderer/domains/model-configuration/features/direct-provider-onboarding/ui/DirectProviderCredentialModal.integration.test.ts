// @vitest-environment jsdom

import { createApp, nextTick, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/domains/settings/public', async importOriginal => {
  const actual = await importOriginal<typeof import('@/domains/settings/public')>();
  return {
    ...actual,
    useSettingsLocalization: () => ({
      settingsMessage: (key: string) => key,
    }),
  };
});

import DirectProviderCredentialModal from './DirectProviderCredentialModal.vue';

async function flushUi(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await nextTick();
}

describe('DirectProviderCredentialModal', () => {
  let app: App<Element> | undefined;
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
  });

  afterEach(() => {
    app?.unmount();
    container.remove();
    app = undefined;
  });

  it('Key 为空时错误挂在 Key 输入框下方，弹窗底部不出现反馈；输入后清除', async () => {
    app = createApp(DirectProviderCredentialModal, {
      providerConnectionDefinitionId: 'openai-api',
      providerName: 'OpenAI',
    });
    app.mount(container);
    await flushUi();

    const save = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button =>
      button.textContent?.includes('settings.modelPicker.dialog.save')
    );
    if (!save) throw new Error('Save button not found');
    save.click();
    await flushUi();

    const field = document.querySelector('.direct-provider-credential-field');
    expect(field?.querySelector('.direct-provider-credential-error')?.textContent).toContain(
      'settings.addModel.error.apiKeyRequired'
    );
    expect(field?.querySelector('input')?.getAttribute('aria-invalid')).toBe('true');
    expect(document.querySelector('.direct-provider-credential-content .settings-feedback')).toBeNull();

    const input = field?.querySelector('input');
    if (!input) throw new Error('Key input not found');
    input.value = 'sk-test';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await flushUi();
    expect(document.querySelector('.direct-provider-credential-error')).toBeNull();
  });
});

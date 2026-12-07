// @vitest-environment jsdom

import { createApp, h } from 'vue';
import { AlertDialog } from '@linnya/renderer-ui';
import { createPinia, setActivePinia } from 'pinia';
import { expect, it, vi } from 'vitest';
import { clearLocalizationRegistryForTest, registerMessageCatalogs, useLocalizationStore } from '@app/localization';
import { cancelConfirmDialog, confirmDialogState, resolveConfirmDialog } from '@/shared/composables/confirmDialog';
import { PLUGIN_CONTRIBUTION_MESSAGE_CATALOG } from '../definitions/pluginContributionMessageCatalog';
import { installGenerationConfirmation } from './confirmPluginGeneration';

const { loadCatalog, readBinding } = vi.hoisted(() => ({ loadCatalog: vi.fn(async () => {}), readBinding: vi.fn(() => 'chosen-text') }));
vi.mock('@/domains/model-configuration', () => ({ loadModelCatalog: loadCatalog, readEffectiveModelPurposeBinding: readBinding }));

it('生成与重试共用全局确认框，按当前语言显示各自的范围，取消不读取模型', async () => {
  setActivePinia(createPinia());
  registerMessageCatalogs(PLUGIN_CONTRIBUTION_MESSAGE_CATALOG);
  const install = vi.fn<Window['electronAPI']['installGenerationConfirmation']>();
  installGenerationConfirmation({ installGenerationConfirmation: install });
  const [[present]] = install.mock.calls;
  const host = document.createElement('div');
  document.body.append(host);
  const dialog = createApp({ render: () => h(AlertDialog, {
    visible: confirmDialogState.visible, title: confirmDialogState.title, message: confirmDialogState.message,
    confirmText: confirmDialogState.confirmText, cancelText: confirmDialogState.cancelText, isConfirmation: true,
    onCancel: cancelConfirmDialog, onConfirm: resolveConfirmDialog,
  }) });
  dialog.mount(host);
  function click(label: string) {
    const button = [...document.querySelectorAll('button')].find(element => element.textContent?.trim() === label);
    if (!button) throw new Error(`Missing button ${label}`);
    button.click();
  }
  const names = { projectName: 'Atlas', pluginName: 'Studio' };
  try {
    const first = present({ ...names, kind: 'image', itemCount: 6, imageCount: 12 }, () => true);
    let humanInput = false;
    const retry = present({ ...names, kind: 'text', itemCount: 1, imageCount: 0 }, () => humanInput);
    await vi.waitFor(() => expect(confirmDialogState.message).toBe('“Studio”请求在项目“Atlas”中生成 6 项图片，共 12 张。'));
    useLocalizationStore().setCurrentLocale('en-US');
    click('取消');
    expect(await first).toBeNull();
    await vi.waitFor(() => expect(confirmDialogState.confirmText).toBe('Generate'));
    expect(confirmDialogState.message).toContain('Items requested (1)');
    click('Generate');
    expect(confirmDialogState.visible).toBe(true);
    expect(loadCatalog).not.toHaveBeenCalled();
    expect(readBinding).not.toHaveBeenCalled();
    humanInput = true;
    click('Generate');
    expect(await retry).toEqual({ modelId: 'chosen-text' });
    expect(readBinding.mock.calls).toEqual([['primary']]);
  } finally {
    cancelConfirmDialog();
    dialog.unmount();
    host.remove();
    clearLocalizationRegistryForTest();
  }
});

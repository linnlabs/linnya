// @vitest-environment jsdom
import { createApp, h } from 'vue';
import { createPinia } from 'pinia';
import { expect, it, vi } from 'vitest';
import * as models from '@plugin/renderer/modelConfiguration';
import { useGenerationModels } from '../base/src/renderer/features/baseDocument/generationModels';

it('reports missing image configuration before submission and updates an open dialog after settings change', async () => {
  const missing = 'image_generation.model_not_configured';
  const available = {
    text: { available: true },
    image: { available: true, shape: 'size' },
  } as const;
  const off = vi.fn();
  const subscribe = vi.spyOn(models, 'subscribeModelConfigurationChanges').mockReturnValue(off);
  const read = vi.spyOn(models, 'readGenerationAvailability').mockImplementation(async () => {
    await Promise.resolve();
    // 宿主预检同步目录会通知已挂载的页面，包括发起读取的页面本身。
    subscribe.mock.calls[0][0]();
    return {
      ...available,
      image: { available: false, reason: missing, messageKey: 'fixture.missingImage' },
    };
  });
  const root = document.createElement('main');
  const app = createApp({
    setup() {
      const { availability } = useGenerationModels();
      return () =>
        h(
          'span',
          `${availability.textModelUnavailableReason ?? ''}|${availability.imageModelUnavailableReason ?? ''}|${availability.image?.shape ?? ''}`
        );
    },
  }).use(createPinia());
  try {
    app.mount(root);
    await vi.waitFor(() => expect(root.textContent).toBe(`|${missing}|`));
    expect(read).toHaveBeenCalledTimes(1);
    read.mockResolvedValue(available);
    subscribe.mock.calls[0][0]();
    await vi.waitFor(() => expect(root.textContent).toBe('||size'));
    read.mockResolvedValue({ ...available, image: { available: true, shape: 'aspect_ratio' } });
    subscribe.mock.calls[0][0]();
    await vi.waitFor(() => expect(root.textContent).toBe('||aspect_ratio'));
  } finally {
    app.unmount();
    vi.restoreAllMocks();
  }
  expect(off).toHaveBeenCalledOnce();
});

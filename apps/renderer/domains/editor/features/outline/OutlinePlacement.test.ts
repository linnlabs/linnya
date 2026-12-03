// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../ui/useEditorLocalization', () => ({
  useEditorLocalization: () => ({ editorMessage: (key: string) => key }),
}));

import OutlineToggleButton from './OutlineToggleButton.vue';
import { resetOutlinePresence, setOutlineHasHeadings } from './store/useOutlineRuntimeState';

describe('OutlineToggleButton 文档窗格内原地挂载', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    resetOutlinePresence();
  });

  afterEach(() => {
    resetOutlinePresence();
  });

  it('直接挂在 .document-pane__body 内，不 Teleport 到 body 且不写固定像素 left', async () => {
    const paneBody = document.createElement('div');
    paneBody.className = 'document-pane__body';
    vi.spyOn(paneBody, 'getBoundingClientRect').mockReturnValue({
      x: 560,
      y: 40,
      left: 560,
      top: 40,
      right: 1440,
      bottom: 900,
      width: 880,
      height: 860,
      toJSON: () => ({}),
    });
    document.body.append(paneBody);

    const mountTarget = document.createElement('div');
    paneBody.append(mountTarget);
    const app = createApp({ render: () => h(OutlineToggleButton) });

    try {
      app.mount(mountTarget);
      setOutlineHasHeadings(true);
      await nextTick();
      await nextTick();

      const button = paneBody.querySelector<HTMLButtonElement>('.outline-toggle-button');
      expect(button).not.toBeNull();
      expect(paneBody.contains(button)).toBe(true);
      expect(document.body.querySelector(':scope > .outline-toggle-button')).toBeNull();
      expect(button?.style.left).toBe('');
      expect(Number.parseInt(button?.style.top ?? '0', 10)).toBeGreaterThan(0);
    } finally {
      app.unmount();
      paneBody.remove();
    }
  });
});

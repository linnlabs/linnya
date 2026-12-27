// @vitest-environment jsdom
import { nextFrame } from '@linnya/renderer-ui';
import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../ui/useEditorLocalization', () => ({
  useEditorLocalization: () => ({ editorMessage: (key: string) => key }),
}));

import OutlineToggleButton from './OutlineToggleButton.vue';
import { resetOutlinePresence, setOutlineHasHeadings, useOutlineRuntimeState } from './store/useOutlineRuntimeState';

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

  it.each(['测量后', '挂载当帧'])('%s关闭文档，过渡事件不会清空新窗格的位置', async timing => {
    const pane = document.createElement('div');
    pane.className = 'document-pane__body';
    document.body.append(pane);
    const app = createApp({ render: () => h(OutlineToggleButton) });
    const state = useOutlineRuntimeState();

    try {
      app.mount(pane);
      try {
        if (timing === '测量后') {
          setOutlineHasHeadings(true);
          await nextTick();
          await nextTick();
          vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue(new DOMRect(120, 40, 900, 720));
          pane.dispatchEvent(new Event('transitionend'));
          await nextFrame();
          expect(state.outlineHostHeight.value).toBe(720);
        }
      } finally {
        app.unmount();
      }

      // 旧按钮卸载后已没有宿主，残留的捕获回调会把下一页刚写入的位置重置为零。
      await nextTick();
      state.setHostGeometry({ left: 120, top: 40, width: 900, height: 640, contentLeftOffset: 0 });
      pane.dispatchEvent(new Event('transitionend'));
      await nextFrame();
      expect(state.outlineHostHeight.value).toBe(640);
    } finally {
      pane.remove();
    }
  });
});

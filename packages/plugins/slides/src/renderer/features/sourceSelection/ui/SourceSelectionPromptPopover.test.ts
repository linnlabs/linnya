// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick } from 'vue';
import { createPinia } from 'pinia';
import SourceSelectionPromptPopover from './SourceSelectionPromptPopover.vue';
import type {
  SourceSelectableElement,
  SourceSelectionPromptAnchor,
} from '..';

vi.mock('@linnya/renderer-ui/icons', () => ({
  CloseIcon: { template: '<span class="mock-close-icon" />' },
  EnterIcon: { template: '<span class="mock-enter-left-icon" />' },
  LinnyaIcon: { template: '<span class="mock-linnya-icon" />' },
}));

const TARGET: SourceSelectableElement = {
  elementId: 'shape-1',
  kind: 'shape',
  sourceSpan: { startLine: 10, endLine: 12 },
  bounds: { x: 1, y: 1, w: 1, h: 1 },
  polygon: [
    { x: 1, y: 1 },
    { x: 2, y: 1 },
    { x: 2, y: 2 },
    { x: 1, y: 2 },
  ],
  zPath: [0],
  summary: 'shape rect',
};

const ANCHOR: SourceSelectionPromptAnchor = {
  selection: { left: 100, top: 100, width: 200, height: 80 },
  viewport: { width: 800, height: 600 },
  stageOrigin: { left: 0, top: 0 },
};

const mountedApps: Array<() => void> = [];

afterEach(() => {
  mountedApps.splice(0).forEach((unmount) => unmount());
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

function mountPrompt(handlers: {
  onSubmit?: (instruction: string) => void;
  onCancel?: () => void;
}): void {
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp(SourceSelectionPromptPopover, {
    targets: [TARGET],
    anchor: ANCHOR,
    disabled: false,
    onSubmit: handlers.onSubmit,
    onCancel: handlers.onCancel,
  });
  app.use(createPinia());
  app.mount(host);
  mountedApps.push(() => {
    app.unmount();
    host.remove();
  });
}

function textarea(): HTMLTextAreaElement {
  const element = document.querySelector<HTMLTextAreaElement>('.source-selection-prompt__textarea');
  if (!element) {
    throw new Error('Expected source selection prompt textarea to be mounted');
  }
  return element;
}

describe('SourceSelectionPromptPopover', () => {
  it('打开的按压不关闭浮层，卸载后不再接收外部按压', async () => {
    const onCancel = vi.fn();
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.addEventListener('pointerdown', () => mountPrompt({ onCancel }));
    trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await nextTick();
    expect(document.activeElement).toBe(textarea());
    textarea().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(onCancel).not.toHaveBeenCalled();
    mountedApps.pop()?.();
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('submits with Enter and keeps Shift+Enter for multiline input', async () => {
    const onSubmit = vi.fn();
    mountPrompt({ onSubmit });
    await nextTick();
    const input = textarea();

    input.value = '把图片改成圆角矩形';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();

    input.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    }));
    expect(onSubmit).not.toHaveBeenCalled();

    input.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    }));
    expect(onSubmit).toHaveBeenCalledWith('把图片改成圆角矩形');
  });

  it('cancels with Escape or outside pointer down', async () => {
    const onCancel = vi.fn();
    mountPrompt({ onCancel });
    await nextTick();

    textarea().dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    document.body.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
    }));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });
});

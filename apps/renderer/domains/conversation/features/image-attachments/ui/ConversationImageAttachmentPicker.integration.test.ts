// @vitest-environment jsdom

import { createApp, h, nextTick, type App } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import ConversationImageAttachmentPicker from './ConversationImageAttachmentPicker.vue';

describe('ConversationImageAttachmentPicker 独立尺寸与交互', () => {
  let app: App | null = null;

  afterEach(() => {
    app?.unmount();
    app = null;
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it('在消息编辑框等非底栏容器中渲染时，使用带自持尺寸的 IconButton 且不依赖底栏作用域变量', async () => {
    const selected: Array<readonly File[]> = [];
    const host = document.createElement('div');
    document.body.append(host);

    app = createApp({
      render: () => h(ConversationImageAttachmentPicker, {
        disabled: false,
        title: '添加图片',
        onFilesSelected: (files: readonly File[]) => selected.push(files),
      }),
    });
    app.mount(host);
    await nextTick();

    const button = host.querySelector<HTMLButtonElement>('.conversation-image-attachment-picker');
    const icon = button?.querySelector('svg.linnya-ui-icon');
    const input = host.querySelector<HTMLInputElement>('.conversation-image-attachment-picker__input');
    expect(button).not.toBeNull();
    expect(icon).not.toBeNull();
    expect(input).not.toBeNull();
    expect(button?.classList.contains('linnya-ui-icon-button')).toBe(true);
    expect(button?.getAttribute('aria-label')).toBe('添加图片');

    // 点击按钮会触发隐藏文件选择框，选中的文件通过 filesSelected 透出。
    const clickSpy = vi.spyOn(input!, 'click').mockImplementation(() => undefined);
    button!.click();
    expect(clickSpy).toHaveBeenCalledTimes(1);

    const file = new File(['png'], 'sample.png', { type: 'image/png' });
    Object.defineProperty(input!, 'files', { configurable: true, value: [file] });
    input!.dispatchEvent(new Event('change'));
    expect(selected).toEqual([[file]]);

    // 样式表不得把图片选择按钮绑定到仅在输入底栏定义的 --input-footer-control-height，也不得用 100% 覆盖图标约束。
    const css = readFileSync(
      resolve(__dirname, '../../../styles/features/image-attachments/ConversationImageAttachments.css'),
      'utf8',
    );
    expect(css).not.toContain('--input-footer-control-height');
    expect(css).not.toMatch(/\.conversation-image-attachment-picker\s+svg\b/);
  });

  it('禁用态点击不会打开文件选择框', async () => {
    const host = document.createElement('div');
    document.body.append(host);

    app = createApp({
      render: () => h(ConversationImageAttachmentPicker, {
        disabled: true,
        title: '添加图片',
      }),
    });
    app.mount(host);
    await nextTick();

    const button = host.querySelector<HTMLButtonElement>('.conversation-image-attachment-picker');
    const input = host.querySelector<HTMLInputElement>('.conversation-image-attachment-picker__input');
    const clickSpy = vi.spyOn(input!, 'click').mockImplementation(() => undefined);
    expect(button?.disabled).toBe(true);
    button?.click();
    expect(clickSpy).not.toHaveBeenCalled();
  });
});

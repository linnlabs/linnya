// @vitest-environment jsdom

import { createApp, h, nextTick, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConversationAttachmentRef } from '@app/schemas';

import { ConversationImagePreviewApiError } from '../definitions/conversationImagePreview';

const loadImage = vi.hoisted(() => vi.fn());
vi.mock('../orchestration/conversationImagePreviewApi', () => ({
  conversationImagePreviewApi: { loadImage },
}));
vi.mock('@/app/navigation', () => ({
  useNavigationScope: () => ({ onScopeWillChange: () => () => undefined }),
}));
vi.mock('../../../ui/useConversationLocalization', () => ({
  useConversationLocalization: () => ({
    currentLocale: ref('zh-CN'),
    conversationMessage: (key: string) => key,
  }),
}));

import ConversationImageAttachmentGallery from './ConversationImageAttachmentGallery.vue';

function attachment(id: string): ConversationAttachmentRef {
  return {
    id,
    kind: 'image',
    assetId: `asset-${id}`,
    mediaType: 'image/png',
    byteLength: 10,
    width: 40,
    height: 30,
    sha256: 'a'.repeat(64),
    fileName: `${id}.png`,
  };
}

async function flush(): Promise<void> {
  for (let index = 0; index < 4; index += 1) {
    await Promise.resolve();
    await nextTick();
  }
}

afterEach(() => {
  document.body.innerHTML = '';
  loadImage.mockReset();
});

describe('ConversationImageAttachmentGallery 失败状态', () => {
  it('只有加载失败给重试按钮；文件不在和已损坏只显示说明', async () => {
    const codes = {
      'asset-missing': 'conversation.image.asset_not_found',
      'asset-corrupt': 'conversation.image.asset_integrity_failed',
      'asset-unreachable': 'conversation.image.preview_failed',
    } as const;
    loadImage.mockImplementation((assetId: keyof typeof codes) => (
      Promise.reject(new ConversationImagePreviewApiError(codes[assetId]))
    ));
    const host = document.createElement('div');
    document.body.append(host);
    const app = createApp({
      render: () => h(ConversationImageAttachmentGallery, {
        attachments: [attachment('missing'), attachment('corrupt'), attachment('unreachable')],
      }),
    });
    app.mount(host);
    await flush();

    // 缩略图放不下整句原因：格子里只有图标，原因在悬浮提示和无障碍名称里。
    const statuses = [...host.querySelectorAll<HTMLElement>('.conversation-image-gallery__status.is-error')];
    expect(statuses.map(element => [
      element.tagName, element.textContent?.trim(), element.dataset['linnyaTooltip'],
    ])).toEqual([
      ['DIV', '', 'conversation.error.imagePreviewUnavailable'],
      ['DIV', '', 'conversation.error.imagePreviewIntegrityFailed'],
      ['BUTTON', '', 'conversation.error.imagePreviewFailed'],
    ]);
    expect(host.querySelectorAll('.is-retryable')).toHaveLength(1);

    loadImage.mockResolvedValueOnce(new Blob(['ok']));
    URL.createObjectURL = vi.fn(() => 'blob:retried');
    URL.revokeObjectURL = vi.fn();
    (host.querySelector('.is-retryable') as HTMLButtonElement).click();
    await flush();
    expect(loadImage).toHaveBeenLastCalledWith('asset-unreachable', expect.any(AbortSignal));
    expect(host.querySelectorAll('.conversation-image-gallery__status.is-error')).toHaveLength(2);

    app.unmount();
  });

  it('大图结果模式有位置时直接写出原因', async () => {
    loadImage.mockRejectedValue(new ConversationImagePreviewApiError('conversation.image.asset_not_found'));
    const host = document.createElement('div');
    document.body.append(host);
    const app = createApp({
      render: () => h(ConversationImageAttachmentGallery, {
        attachments: [attachment('missing')], displayMode: 'result',
      }),
    });
    app.mount(host);
    await flush();

    expect(host.querySelector('.conversation-image-gallery__status.is-error')?.textContent?.trim())
      .toBe('conversation.error.imagePreviewUnavailable');
    app.unmount();
  });
});

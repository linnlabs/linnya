// @vitest-environment jsdom

import { createPinia } from 'pinia';
import { createApp, h, nextTick, ref, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationFileLinkResolveRequest } from '@app/schemas';
import { CONVERSATION_RENDER_SCOPE_KEY } from '../../../../definitions/conversationRenderScope';
import { registerConversationResourceLinkPort } from '../../../../features/resource-link';
import ConversationMarkdownRenderer from './ConversationMarkdownRenderer';

const resolved: ConversationFileLinkResolveRequest[] = [];
let app: App<Element> | null = null;

beforeEach(() => {
  resolved.length = 0;
  registerConversationResourceLinkPort({
    resolve: async request => {
      resolved.push(request);
      return { state: 'missing', locator: request.locator, issue_code: 'target_missing' };
    },
    open: vi.fn(),
  });
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

function mount(initial: string, streaming = false) {
  const content = ref(initial);
  const isStreaming = ref(streaming);
  const host = document.createElement('div');
  document.body.append(host);
  app = createApp({ render: () => h(ConversationMarkdownRenderer, { content: content.value, isStreaming: isStreaming.value }) });
  app.use(createPinia());
  app.provide(CONVERSATION_RENDER_SCOPE_KEY, Object.freeze({ conversationId: 'conversation-a' }));
  app.mount(host);
  return { host, content, isStreaming };
}

const readLinks = (host: HTMLElement) => [...host.querySelectorAll('a')].map(link => [link.textContent, link.getAttribute('href')]);

describe('回答里的 Markdown 图片', () => {
  it('网络图片在正文、列表和表格里都是可点开的链接，不自动请求；徽章只保留外层链接', () => {
    const { host } = mount([
      '前 ![海岸](https://example.com/coast.png) 后',
      '- ![](https://example.com/plain.png)',
      '| 图 |\n| --- |\n| ![格内](https://example.com/cell.png) |',
      '[![状态](https://example.com/badge.svg)](https://example.com/build)',
    ].join('\n\n'));

    expect(host.querySelector('img')).toBeNull();
    expect(readLinks(host)).toEqual([
      ['海岸', 'https://example.com/coast.png'],
      ['https://example.com/plain.png', 'https://example.com/plain.png'],
      ['格内', 'https://example.com/cell.png'],
      ['状态', 'https://example.com/build'],
    ]);
    expect(host.querySelector('p')?.textContent).toBe('前 海岸 后');
  });

  it('文件地址的图片走所属对话的文件链接；越出目录、受管媒体、内嵌数据等地址只留文字', async () => {
    const { host } = mount([
      '![文稿](workspace:/报告.md)',
      '![](conversation:/图/走势%20一.png)',
      '![越界](conversation:/../别的对话/a.png)',
      '![](conversation:/..%2F别的对话%2Fb.png)',
      '![媒体](media://load/image/L3RtcC9hLnBuZw)',
      '![内嵌](data:image/png;base64,AAAA)',
      '![](images/c%20d.png)',
    ].join('\n\n'));
    await nextTick();

    expect(host.querySelector('img')).toBeNull();
    expect(resolved).toEqual([
      { conversation_id: 'conversation-a', locator: 'workspace:/报告.md' },
      { conversation_id: 'conversation-a', locator: 'conversation:/图/走势 一.png' },
    ]);
    const paragraphs = [...host.querySelectorAll('p')].map(paragraph => paragraph.textContent);
    expect(paragraphs.slice(2)).toEqual(['越界', 'b.png', '媒体', '内嵌', 'c d.png']);
  });

  it('流式中地址没写完时什么都不显示，写完后一次出现完整链接', async () => {
    vi.useFakeTimers();
    const { host, content, isStreaming } = mount('文', true);
    const advance = async (next: string) => {
      content.value = next;
      await nextTick();
      vi.advanceTimersByTime(60);
      await nextTick();
    };
    for (const partial of ['文 ![', '文 ![图](https://exam', '文 ![图](https://example.com/a.pn', '文 [![图](https://example.com/a']) {
      await advance(partial);
      expect(host.querySelector('img')).toBeNull();
      expect(host.textContent?.trim()).toBe('文');
    }
    await advance('文 ![图](https://example.com/a.png)');
    isStreaming.value = false;
    await nextTick();
    expect(readLinks(host)).toEqual([['图', 'https://example.com/a.png']]);
  });
});

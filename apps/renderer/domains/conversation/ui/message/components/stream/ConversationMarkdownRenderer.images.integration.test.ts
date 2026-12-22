// @vitest-environment jsdom

import { createPinia } from 'pinia';
import { createApp, h, nextTick, ref, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ConversationFileLocatorSchema,
  type ConversationFileImage,
  type ConversationFileLinkResolveRequest,
} from '@app/schemas';
import { CONVERSATION_RENDER_SCOPE_KEY } from '../../../../definitions/conversationRenderScope';
import { registerConversationResourceLinkPort } from '../../../../features/resource-link';
import { createTestAnswerMessage } from '../../../../testing/functions/createConversationTestMessage';
import { estimateConversationMessageLayout } from '../../../conversationView/utils/contentHeightEstimator';
import { defaultEstimationRegistry } from '../../../conversationView/utils/estimationRegistry';
import ConversationMarkdownRenderer from './ConversationMarkdownRenderer';

const resolved: ConversationFileLinkResolveRequest[] = [];
/** 对话目录里现有的文件；null 表示在，但不能当图片显示。 */
const files = new Map<string, ConversationFileImage | null>();
const open = vi.fn();
let app: App<Element> | null = null;
let conversationId = '';
let conversationCount = 0;

beforeEach(() => {
  resolved.length = 0;
  files.clear();
  open.mockReset();
  // 已知图片按对话记在页面内存里；每条用例换一个对话，互不影响。
  conversationId = `conversation-${conversationCount += 1}`;
  vi.stubGlobal('linnyaMedia', {
    buildConversationImageUrl: (request: { conversation_id: string; locator: string }) => (
      `media://load/conversation-image/${request.conversation_id}${request.locator.slice('conversation:'.length)}`
    ),
  });
  registerConversationResourceLinkPort({
    resolve: async request => {
      resolved.push(request);
      const image = files.get(request.locator);
      const locator = ConversationFileLocatorSchema.safeParse(request.locator);
      if (image === undefined || !locator.success) {
        return { state: 'missing', locator: request.locator, issue_code: 'target_missing' };
      }
      return { state: 'ready', kind: 'conversation', locator: locator.data, file_name: 'file', image };
    },
    open,
  });
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mount(initial: string, streaming = false) {
  const content = ref(initial);
  const isStreaming = ref(streaming);
  const host = document.createElement('div');
  document.body.append(host);
  app = createApp({ render: () => h(ConversationMarkdownRenderer, { content: content.value, isStreaming: isStreaming.value }) });
  app.use(createPinia());
  app.provide(CONVERSATION_RENDER_SCOPE_KEY, Object.freeze({ conversationId }));
  app.mount(host);
  return { host, content, isStreaming };
}

/** 解析结果与随后的渲染各等一轮。 */
async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await nextTick();
}
const image = (width: number, height: number, revision = 'v1'): ConversationFileImage => ({ width, height, revision });
const readImages = (host: HTMLElement) => [...host.querySelectorAll('img')].map(element => ({
  alt: element.alt, src: element.getAttribute('src'), width: element.style.width, ratio: element.style.aspectRatio,
}));
const estimate = (id: string, content: string, widthPx = 756) => (
  estimateConversationMessageLayout(
    createTestAnswerMessage({ id, content, timestamp: 0 }), defaultEstimationRegistry, widthPx, conversationId,
  ).estimatedHeight
);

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
      { conversation_id: conversationId, locator: 'workspace:/报告.md' },
      { conversation_id: conversationId, locator: 'conversation:/图/走势 一.png' },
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

  it('对话图片按所在位置显示：独占一行用完整上限，跟着文字和表格里减半，小图不放大', async () => {
    files.set('conversation:/图/宽 图.png', image(1200, 600));
    files.set('conversation:/长.png', image(500, 5000));
    files.set('conversation:/小.png', image(48, 24));
    const { host } = mount([
      '![走势](conversation:/图/宽%20图.png)',
      '看这张 ![](conversation:/图/宽%20图.png) 就明白 ![小](conversation:/小.png)',
      '- 列表\n  ![长图](conversation:/长.png)',
      '| 图 |\n| --- |\n| ![格内](conversation:/图/宽%20图.png) |',
    ].join('\n\n'));
    expect(host.querySelector('img')).toBeNull();
    expect(host.querySelectorAll('.is-pending')).toHaveLength(5);
    await settle();

    const wide = `media://load/conversation-image/${conversationId}/图/宽 图.png#v1`;
    expect(readImages(host)).toEqual([
      { alt: '走势', src: wide, width: '600px', ratio: '1200 / 600' },
      { alt: '宽 图.png', src: wide, width: '300px', ratio: '1200 / 600' },
      { alt: '小', src: `media://load/conversation-image/${conversationId}/小.png#v1`, width: '48px', ratio: '48 / 24' },
      { alt: '长图', src: `media://load/conversation-image/${conversationId}/长.png#v1`, width: '40px', ratio: '500 / 5000' },
      { alt: '格内', src: wide, width: '300px', ratio: '1200 / 600' },
    ]);
    expect(host.querySelectorAll('p')[1]?.querySelector('br')).toBeNull();
  });

  it('文件不在、不能当图片、内容读不出来时都是原来的文件链接，读不出的版本不反复重试', async () => {
    files.set('conversation:/太大.png', null);
    files.set('conversation:/坏.png', image(100, 50));
    const content = '![没了](conversation:/没了.png)\n\n![太大](conversation:/太大.png)\n\n![坏图](conversation:/坏.png)';
    const { host } = mount(content);
    await settle();
    host.querySelector('img')?.dispatchEvent(new Event('error'));
    await nextTick();

    expect(host.querySelector('img')).toBeNull();
    expect([...host.querySelectorAll('.conversation-resource-link__status')]).toHaveLength(1);
    expect(host.querySelector('.conversation-resource-link--missing')?.textContent).toContain('没了');
    host.querySelectorAll('a')[2]?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      conversationId, target: expect.objectContaining({ locator: 'conversation:/坏.png' }),
    }));

    app?.unmount();
    const again = mount(content).host;
    await settle();
    expect(again.querySelector('img')).toBeNull();

    files.set('conversation:/坏.png', image(100, 50, 'v2'));
    app?.unmount();
    const repaired = mount(content).host;
    await settle();
    expect(readImages(repaired).map(item => item.alt)).toEqual(['坏图']);
  });

  it('重新挂载直接按上次的尺寸显示，不再占位；同名覆盖后换成新图', async () => {
    files.set('conversation:/图.png', image(800, 400));
    mount('![图](conversation:/图.png)');
    await settle();
    app?.unmount();

    files.set('conversation:/图.png', image(400, 400, 'v2'));
    const { host } = mount('![图](conversation:/图.png)');
    expect(readImages(host).map(item => item.ratio)).toEqual(['800 / 400']);
    await settle();
    expect(readImages(host)).toMatchObject([{ ratio: '400 / 400', src: expect.stringMatching(/#v2$/u) }]);
  });

  it('流式中地址写完才出现图片，写完前没有占位和裂图；外层有链接的只留文字', async () => {
    vi.useFakeTimers();
    files.set('conversation:/a.png', image(300, 200));
    const { host, content } = mount('文', true);
    for (const partial of ['文 ![图](conversation:/a', '文 ![图](conversation:/a.pn']) {
      content.value = partial;
      await nextTick();
      vi.advanceTimersByTime(60);
      await nextTick();
      expect(host.querySelector('img, .is-pending')).toBeNull();
    }
    content.value = '文 ![图](conversation:/a.png) [![徽章](conversation:/a.png)](https://example.com)';
    await nextTick();
    vi.advanceTimersByTime(60);
    await settle();
    expect(readImages(host).map(item => item.alt)).toEqual(['图']);
    expect(host.querySelector('a.md-link')?.textContent).toBe('徽章');
  });

  it('估高与显示用同一份尺寸：解析前按占位算，解析后按真实比例算，退回链接后按一行文字算', async () => {
    files.set('conversation:/宽.png', image(1200, 600));
    const line = '![走势](conversation:/宽.png)';
    const text = estimate('text', '走势');
    expect(estimate('before', line)).toBeCloseTo(text - 22 + 400, 0);

    const { host } = mount(line);
    await settle();
    const [shown] = readImages(host);
    expect(shown).toMatchObject({ width: '600px', ratio: '1200 / 600' });
    expect(estimate('after', line)).toBeCloseTo(text - 22 + 300, 0);
    expect(estimate('narrow', line, 456)).toBeCloseTo(text - 22 + 200, 0);
    expect(estimate('inline', `前 ${line} 后`)).toBeCloseTo(text - 22 + 150, 0);
    expect(estimate('caption', `说明：\n${line}\n尾`)).toBeCloseTo(text + 22 + 300, 0);
    const cell = (value: string) => `| 图 |\n| --- |\n| ${value} |`;
    expect(estimate('cell', cell(line)) - estimate('cell-text', cell('走势'))).toBeCloseTo(150 - 22, 0);

    const message = createTestAnswerMessage({ id: 'cached', content: line, timestamp: 0 });
    const cached = () => estimateConversationMessageLayout(message, defaultEstimationRegistry, 756, conversationId).estimatedHeight;
    expect(cached()).toBeCloseTo(text - 22 + 300, 0);
    host.querySelector('img')?.dispatchEvent(new Event('error'));
    expect(cached()).toBeCloseTo(text, 0);
  });
});

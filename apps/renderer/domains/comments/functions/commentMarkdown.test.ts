// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

const openExternalUrlMock = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/shared/utils/openExternalUrl', () => ({ openExternalUrl: openExternalUrlMock }));

import {
  handleCommentMarkdownLinkClick,
  loadCommentMarkdownRuntime,
  renderCommentMarkdownFragment,
} from './commentMarkdown';

describe('commentMarkdown', () => {
  it('按需加载 Markdown 只读投影并正确渲染列表、代码、链接、@提及与安全拦截', async () => {
    const runtime = await loadCommentMarkdownRuntime();
    const markdown = [
      '发给 a@Linnya，请 @同事 和 @Linnya Agent 核对，另有 @Linnya Agent 与 [定价页](https://example.com/pricing)，不要点 [脚本](javascript:alert(1))。',
      '',
      '- 第一项包含 `max_tokens`',
      '- 第二项',
      '',
      '```ts',
      'const limit = 60;',
      '```',
      '',
      '![说明图片](https://example.com/pic.png)',
    ].join('\n');

    const host = document.createElement('div');
    host.append(renderCommentMarkdownFragment(markdown, document, runtime, [
      { agentId: 'default', name: 'Linnya Agent', isDefault: true },
    ]));
    host.addEventListener('click', handleCommentMarkdownLinkClick);
    document.body.append(host);

    try {
      expect(host.querySelectorAll('ul li').length).toBe(2);
      expect(host.querySelector('pre code')?.textContent).toContain('const limit = 60;');
      // 只标出真正交给的那一个：同事、邮箱和后面重复的都不是。
      expect([...host.querySelectorAll('.comment-markdown__mention')].map(mention => mention.textContent)).toEqual(['@Linnya Agent']);
      expect(host.textContent).toContain('发给 a@Linnya，请 @同事 和 @Linnya Agent 核对，另有 @Linnya Agent 与 定价页');
      // 评论不放图片：img 降级为 alt 文本。
      expect(host.querySelector('img')).toBeNull();
      expect(host.textContent).toContain('说明图片');

      const anchors = [...host.querySelectorAll('a')];
      const safeLink = anchors.find(a => a.textContent === '定价页');
      const unsafeLink = anchors.find(a => a.textContent === '脚本');
      expect(safeLink?.getAttribute('href')).toBe('https://example.com/pricing');
      expect(unsafeLink?.hasAttribute('href')).toBe(false);

      openExternalUrlMock.mockClear();
      const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
      safeLink?.dispatchEvent(clickEvent);
      expect(clickEvent.defaultPrevented).toBe(true);
      expect(openExternalUrlMock).toHaveBeenCalledExactlyOnceWith('https://example.com/pricing');
    } finally {
      host.remove();
    }
  });
});

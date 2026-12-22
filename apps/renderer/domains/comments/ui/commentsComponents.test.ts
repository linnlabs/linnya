// @vitest-environment jsdom
import { createApp, h, nextTick, ref, type Component } from 'vue';
import { createPinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentCommentAuthor, DocumentCommentThread } from '@app/schemas';
import { useLocalizationStore } from '@/app/localization';

const openExternalUrlMock = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/shared/utils/openExternalUrl', () => ({ openExternalUrl: openExternalUrlMock }));

import CommentComposer from './CommentComposer.vue';
import CommentList from './CommentList.vue';
import CommentThread from './CommentThread.vue';
import CommentThreadGroup from './CommentThreadGroup.vue';
import type {
  CommentDeleteEvent,
  CommentEditSubmitEvent,
  CommentOpenConversationEvent,
  CommentReplySubmitEvent,
  CommentSetResolvedEvent,
} from '../definitions/commentUi';
import { loadCommentMarkdownRuntime } from '../functions/commentMarkdown';

const USER: DocumentCommentAuthor = { kind: 'user' };
const LINNYA: DocumentCommentAuthor = {
  kind: 'agent',
  agentId: null,
  name: 'Linnya',
  conversationId: 'conv-linnya-1',
};
const REVIEW: DocumentCommentAuthor = {
  kind: 'agent',
  agentId: 'review',
  name: '审阅',
  conversationId: 'conv-review-2',
};

const NOW = new Date('2026-12-22T12:00:00+08:00').getTime();

function makeThread(
  id: string,
  overrides: Partial<DocumentCommentThread> = {},
): DocumentCommentThread {
  return {
    id,
    author: USER,
    body: `评论正文 ${id}`,
    createdAt: NOW - 600_000,
    target: {
      part: `part-${id}`,
      quote: { start: 0, text: `原文摘录 ${id}`, before: '', after: '' },
      label: `段落 ${id}`,
      excerpt: `原文摘录 ${id}`,
    },
    anchor: 'current',
    resolvedAt: null,
    replies: [],
    ...overrides,
  };
}

const activeCleanups: (() => void)[] = [];

function mountComponent(root: Component) {
  const host = document.createElement('div');
  document.body.append(host);
  const pinia = createPinia();
  const app = createApp(root).use(pinia);
  app.mount(host);
  const cleanup = () => {
    app.unmount();
    host.remove();
  };
  activeCleanups.push(cleanup);
  return { host, pinia, cleanup };
}

async function flush() {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  await nextTick();
}

afterEach(() => {
  while (activeCleanups.length > 0) {
    activeCleanups.pop()?.();
  }
  openExternalUrlMock.mockClear();
});

describe('CommentComposer', () => {
  it('Enter 发送、Shift+Enter 不发送、输入法组字不发送、Esc 取消、发送中不重复发送、失败保留文字', async () => {
    const draft = ref('第一行');
    const submitting = ref(false);
    const error = ref<string | null>(null);
    const submits: string[] = [];
    let cancels = 0;

    const { host } = mountComponent({
      setup() {
        return () =>
          h(CommentComposer, {
            modelValue: draft.value,
            'onUpdate:modelValue': (val: string) => {
              draft.value = val;
            },
            mode: 'new',
            submitting: submitting.value,
            error: error.value,
            onSubmit: (body: string) => {
              submits.push(body);
            },
            onCancel: () => {
              cancels += 1;
            },
          });
      },
    });

    const textarea = host.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(textarea).toBeTruthy();

    // 输入法组字期间 Enter 不发送。
    textarea.dispatchEvent(new Event('compositionstart'));
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(submits).toEqual([]);
    textarea.dispatchEvent(new Event('compositionend'));

    // isComposing=true 的 Enter 也不发送。
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }),
    );
    expect(submits).toEqual([]);

    // Shift+Enter 换行不发送。
    const shiftEnter = new KeyboardEvent('keydown', {
      key: 'Enter',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    textarea.dispatchEvent(shiftEnter);
    expect(shiftEnter.defaultPrevented).toBe(false);
    expect(submits).toEqual([]);

    // 正常 Enter 发送。
    const plainEnter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    textarea.dispatchEvent(plainEnter);
    expect(plainEnter.defaultPrevented).toBe(true);
    expect(submits).toEqual(['第一行']);

    // 发送中禁止重复发。
    submitting.value = true;
    await nextTick();
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    host.querySelector<HTMLButtonElement>('.comment-composer__send')?.click();
    expect(submits).toEqual(['第一行']);

    // 失败时文字保留并显示错误。
    submitting.value = false;
    error.value = '网络异常，请重试。';
    await nextTick();
    expect(textarea.value).toBe('第一行');
    expect(host.querySelector('[role="alert"]')?.textContent?.trim()).toBe('网络异常，请重试。');

    // Esc 取消。
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(cancels).toBe(1);
  });

  it('修改模式无改动时提交按取消处理', async () => {
    const draft = ref('原始正文');
    const submits: string[] = [];
    let cancels = 0;

    const { host } = mountComponent({
      setup() {
        return () =>
          h(CommentComposer, {
            modelValue: draft.value,
            'onUpdate:modelValue': (val: string) => {
              draft.value = val;
            },
            mode: 'edit',
            initialValue: '原始正文',
            onSubmit: (body: string) => submits.push(body),
            onCancel: () => {
              cancels += 1;
            },
          });
      },
    });

    const saveButton = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
      b => b.textContent?.trim() === '保存',
    )!;
    saveButton.click();
    expect(submits).toEqual([]);
    expect(cancels).toBe(1);

    // 改动后提交正常触发 submit。
    draft.value = '修改后的正文';
    await nextTick();
    saveButton.click();
    expect(submits).toEqual(['修改后的正文']);
  });
});

describe('CommentThread', () => {
  it('收起态显示两行摘要与回复概括，展开态渲染 Markdown、安全链接、Agent 图标与打开对话', async () => {
    const isOpen = ref(false);
    const openedConversations: string[] = [];
    const thread = makeThread('t1', {
      body: '请核对 **60 次** 与 [定价页](https://example.com/pricing)。',
      replies: [
        {
          id: 'r1',
          author: LINNYA,
          body: '已核对，包含:\n\n- 第一项\n- `limit = 60`',
          createdAt: NOW - 120_000,
        },
      ],
    });

    const { host } = mountComponent({
      setup() {
        return () =>
          h(CommentThread, {
            thread,
            open: isOpen.value,
            onOpen: () => {
              isOpen.value = true;
            },
            onClose: () => {
              isOpen.value = false;
            },
            onOpenConversation: (payload: CommentOpenConversationEvent) => {
              openedConversations.push(payload.conversationId);
            },
          });
      },
    });

    // 收起态：去掉 Markdown 标记，显示 1 条回复摘要。
    expect(host.querySelector('.comment-thread__excerpt')?.textContent).toBe('请核对 60 次 与 定价页。');
    expect(host.querySelector('.comment-thread__summary')?.textContent).toContain('1 条回复 · Linnya');
    expect(host.querySelector('textarea')).toBeNull();

    // 点击展开。
    host.querySelector<HTMLButtonElement>('.comment-thread__trigger')!.click();
    await loadCommentMarkdownRuntime();
    await flush();
    expect(isOpen.value).toBe(true);
    expect(host.querySelector('textarea')).toBeTruthy();

    // 展开态使用只读 Markdown 渲染链接、列表与代码。
    const link = host.querySelector<HTMLAnchorElement>('.comment-markdown a[href]');
    expect(link?.getAttribute('href')).toBe('https://example.com/pricing');
    link?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    expect(openExternalUrlMock).toHaveBeenCalledExactlyOnceWith('https://example.com/pricing');
    expect(host.querySelectorAll('.comment-markdown ul li').length).toBe(2);
    expect(host.querySelector('.comment-markdown code')?.textContent).toBe('limit = 60');

    // Agent 回复带 Linnya 图标和“打开对话”。
    expect(host.querySelectorAll('.comment-thread__agent-icon').length).toBe(1);
    const openConvBtn = host.querySelector<HTMLButtonElement>('.comment-thread__link')!;
    expect(openConvBtn.textContent?.trim()).toBe('打开对话');
    openConvBtn.click();
    expect(openedConversations).toEqual(['conv-linnya-1']);
  });

  it('回复与修改支持提交锁、失败保留文案、成功清空/关闭，以及按权限展示菜单项', async () => {
    const replyEvents: CommentReplySubmitEvent[] = [];
    const editEvents: CommentEditSubmitEvent[] = [];
    const deletedIds: string[] = [];
    const actor = ref<DocumentCommentAuthor>(USER);
    const thread = ref(
      makeThread('t1', {
        author: USER,
        body: '原首条内容',
        replies: [
          { id: 'r-agent', author: REVIEW, body: '审阅意见', createdAt: NOW - 60_000 },
        ],
      }),
    );

    const { host } = mountComponent({
      setup() {
        return () =>
          h(CommentThread, {
            thread: thread.value,
            open: true,
            actor: actor.value,
            onReply: (event: CommentReplySubmitEvent) => replyEvents.push(event),
            onEdit: (event: CommentEditSubmitEvent) => editEvents.push(event),
            onDelete: (event: CommentDeleteEvent) => deletedIds.push(event.commentId),
          });
      },
    });

    await flush();

    // 1. 回复提交：发送中不重复发 -> 失败保留文字显示原因 -> 再次提交成功清空。
    const replyInput = host.querySelector<HTMLTextAreaElement>('.comment-thread__composer textarea')!;
    replyInput.value = '马上核对';
    replyInput.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    replyInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await nextTick();
    // 尚未 done 时第二次按 Enter 不会重复发。
    replyInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(replyEvents.length).toBe(1);

    // 失败回执：保留文字并显示原因。
    replyEvents[0]!.done({ ok: false, code: 'comment_failed' });
    await nextTick();
    expect(replyInput.value).toBe('马上核对');
    expect(host.querySelector('.comment-composer__error')?.textContent).toContain('提交失败');

    // 再次提交并成功：清空输入框。
    replyInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(replyEvents.length).toBe(2);
    replyEvents[1]!.done({ ok: true });
    await nextTick();
    expect(replyInput.value).toBe('');

    // 2. 用户视角：自己首条菜单有“修改”“删除”；Agent 回复菜单只有“删除”。
    const moreButtons = host.querySelectorAll<HTMLButtonElement>('button[aria-label="更多操作"]');
    expect(moreButtons.length).toBe(2);

    // 打开 Agent 回复的更多菜单：不能改、可以删。
    moreButtons[1]!.click();
    await flush();
    const agentReplyMenuTexts = [...document.querySelectorAll('[role="menuitem"]')].map(el =>
      el.textContent?.trim(),
    );
    expect(agentReplyMenuTexts).toEqual(['删除']);
    document.querySelector<HTMLElement>('[role="menuitem"]')?.click();
    await flush();
    expect(deletedIds).toEqual(['r-agent']);

    // 打开用户首条的更多菜单：能改也能删。
    moreButtons[0]!.click();
    await flush();
    const activePortal = [...document.querySelectorAll<HTMLElement>('.comment-action-menu__portal')].find(
      el => !el.className.includes('leave'),
    )!;
    const rootMenuItems = [...activePortal.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(rootMenuItems.map(el => el.textContent?.trim())).toEqual(['修改', '删除']);
    rootMenuItems[0]!.click();
    await flush();

    // 进入原位修改。
    const editTextarea = host.querySelector<HTMLTextAreaElement>('.comment-thread__body textarea')!;
    expect(editTextarea.value).toBe('原首条内容');
    editTextarea.value = '更新后的首条内容';
    editTextarea.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    editTextarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(editEvents.length).toBe(1);
    expect(editEvents[0]!.body).toBe('更新后的首条内容');
    editEvents[0]!.done({ ok: true });
    await nextTick();
    expect(host.querySelector('.comment-thread__body textarea')).toBeNull();

    // 3. 切换为审阅 Agent 身份：不能解决，用户首条没有更多菜单，自己的回复有修改和删除。
    actor.value = REVIEW;
    await nextTick();
    expect(host.querySelector('button[aria-label="标为已解决"]')).toBeNull();
    const reviewMoreButtons = host.querySelectorAll<HTMLButtonElement>('button[aria-label="更多操作"]');
    expect(reviewMoreButtons.length).toBe(1);
  });

  it('已解决状态显示“重新打开”且隐藏回复框；原文已改动与内容已删除显示划掉原文和原因', async () => {
    const resolvedEvents: boolean[] = [];
    const resolvedThread = makeThread('r1', {
      resolvedAt: NOW - 10_000,
      anchor: 'changed',
    });

    const { host } = mountComponent({
      setup() {
        return () =>
          h(CommentThread, {
            thread: resolvedThread,
            open: true,
            onSetResolved: (payload: CommentSetResolvedEvent) => resolvedEvents.push(payload.resolved),
          });
      },
    });

    await flush();
    expect(host.querySelector('.comment-thread__composer')).toBeNull();
    const reopenBtn = host.querySelector<HTMLButtonElement>('button[aria-label="重新打开"]')!;
    expect(reopenBtn).toBeTruthy();
    reopenBtn.click();
    expect(resolvedEvents).toEqual([false]);

    expect(host.querySelector('.comment-quote.is-lost q')?.textContent).toBe('原文摘录 r1');
    expect(host.querySelector('.comment-quote__status')?.textContent).toBe('原文已改动');
  });
});

describe('CommentThreadGroup', () => {
  it('六条评论收起后两条，点击“还有 2 条”展开；要打开的在收起部分时自动全部展开；键盘 Enter 展开、Esc 收起并还焦点', async () => {
    const threads = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map(id => makeThread(id));
    const activeId = ref<string | null>(null);

    const { host } = mountComponent({
      setup() {
        return () =>
          h(CommentThreadGroup, {
            threads,
            activeThreadId: activeId.value,
            'onUpdate:activeThreadId': (id: string | null) => {
              activeId.value = id;
            },
          });
      },
    });

    expect(host.querySelectorAll('.comment-group__row').length).toBe(4);
    expect(host.querySelector('.comment-group__fold')?.textContent?.trim()).toBe('还有 2 条');

    // 外部指定打开第 5 条（在收起部分里）时自动全部展开，同时只展开那一条。
    activeId.value = 'a5';
    await flush();
    expect(host.querySelector('.comment-group__fold')).toBeNull();
    expect(host.querySelectorAll('.comment-group__expanded').length).toBe(1);
    expect(host.querySelectorAll('.comment-group__row').length).toBe(5);

    // 在展开的第 5 条里按 Esc 收起，焦点回到第 5 条那一行。
    const composer = host.querySelector<HTMLTextAreaElement>('.comment-group__expanded textarea')!;
    composer.focus();
    composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await flush();
    expect(activeId.value).toBeNull();
    const row5 = host.querySelector<HTMLButtonElement>('.comment-group__row[data-thread-id="a5"]')!;
    expect(document.activeElement).toBe(row5);

    // 键盘在行上按点击（原生 button 承接 Enter / Space）重新展开。
    row5.click();
    await flush();
    expect(activeId.value).toBe('a5');
  });
});

describe('CommentList', () => {
  it('支持双页签与条数、内容已删除置底且不发 reveal、空态、批量解决 Agent 已回复、语言切换与 200 条列表', async () => {
    const activeId = ref<string | null>(null);
    const revealed: string[] = [];
    const batchResolved: (readonly string[])[] = [];
    const threads = ref<DocumentCommentThread[]>([
      makeThread('del-1', { anchor: 'deleted' }),
      makeThread('open-1', {
        replies: [{ id: 'r1', author: LINNYA, body: '已改好', createdAt: NOW - 5000 }],
      }),
      makeThread('open-2', {
        replies: [
          { id: 'r1', author: LINNYA, body: '要改吗', createdAt: NOW - 5000 },
          { id: 'r2', author: USER, body: '先不改', createdAt: NOW - 2000 },
        ],
      }),
      makeThread('done-1', { resolvedAt: NOW - 1000 }),
    ]);

    const { host, pinia } = mountComponent({
      setup() {
        return () =>
          h(CommentList, {
            threads: threads.value,
            activeThreadId: activeId.value,
            'onUpdate:activeThreadId': (id: string | null) => {
              activeId.value = id;
            },
            onReveal: (id: string) => revealed.push(id),
            onResolveAgentReplied: (ids: readonly string[]) => batchResolved.push(ids),
          });
      },
    });

    // 页签条数正确。
    const tabButtons = host.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect(tabButtons[0]?.textContent).toContain('未解决');
    expect(tabButtons[0]?.textContent).toContain('3');
    expect(tabButtons[1]?.textContent).toContain('已解决');
    expect(tabButtons[1]?.textContent).toContain('1');

    // 内容已删除排在最后。
    const orderedIds = [...host.querySelectorAll<HTMLElement>('.comment-list__item')].map(
      el => el.dataset.threadId,
    );
    expect(orderedIds).toEqual(['open-1', 'open-2', 'del-1']);

    // 点正常项展开并发出 reveal；点已删除项展开但不发出 reveal。
    host.querySelector<HTMLButtonElement>('[data-thread-id="open-1"] .comment-thread__trigger')!.click();
    await flush();
    expect(activeId.value).toBe('open-1');
    expect(revealed).toEqual(['open-1']);

    host.querySelector<HTMLButtonElement>('[data-thread-id="del-1"] .comment-thread__trigger')!.click();
    await flush();
    expect(activeId.value).toBe('del-1');
    expect(revealed).toEqual(['open-1']);

    // 未解决页底部显示“把 Agent 已回复的 1 条标为已解决”。
    const batchButton = host.querySelector<HTMLButtonElement>('.comment-list__footer button')!;
    expect(batchButton.textContent?.trim()).toBe('把 Agent 已回复的 1 条标为已解决');
    batchButton.click();
    expect(batchResolved).toEqual([['open-1']]);

    // 切到已解决页，不显示批量按钮。
    tabButtons[1]!.click();
    await nextTick();
    expect(host.querySelector('.comment-list__footer')).toBeNull();
    expect(host.querySelectorAll('.comment-list__item').length).toBe(1);

    // 切换英文文案正常。
    useLocalizationStore(pinia).setCurrentLocale('en-US');
    await nextTick();
    expect(host.querySelector('.comment-list__title')?.textContent).toBe('Comments');

    // 清空数据出现空态说明。
    threads.value = [];
    await nextTick();
    expect(host.querySelector('.comment-list__empty')?.textContent?.trim()).toBe('No resolved comments.');
  });

  it('200 条列表自动启用虚拟化，仅挂载视口附近条目', async () => {
    const bulkThreads = Array.from({ length: 200 }, (_, i) => makeThread(`bulk-${i + 1}`));
    const widthSpy = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(344);
    const heightSpy = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
    try {
      const { host } = mountComponent({
        setup() {
          return () => h(CommentList, { threads: bulkThreads });
        },
      });
      await flush();
      const renderedCount = host.querySelectorAll('.comment-list__item').length;
      expect(renderedCount).toBeGreaterThan(0);
      expect(renderedCount).toBeLessThan(40);
    } finally {
      widthSpy.mockRestore();
      heightSpy.mockRestore();
    }
  });
});

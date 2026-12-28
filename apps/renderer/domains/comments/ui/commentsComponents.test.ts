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
import { useCommentDraftStore } from '../store/commentDraftStore';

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

    // 从发送到有结果，焦点都在输入框里：点按钮发送也一样，失败后能直接接着改。
    submitting.value = false;
    await nextTick();
    host.querySelector<HTMLButtonElement>('.comment-composer__send')!.click();
    expect(submits).toEqual(['第一行', '第一行']);
    submitting.value = true;
    await nextTick();
    expect(document.activeElement).toBe(textarea);
    expect([textarea.disabled, textarea.readOnly]).toEqual([false, true]);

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
  it('收起态按钮内不含块级元素；自己打开时焦点移到讨论容器，外部设 open 不抢焦点，Esc 收起归还焦点', async () => {
    const isOpen = ref(false);
    const outsideButton = document.createElement('button');
    document.body.append(outsideButton);
    const thread = makeThread('t-focus', {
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
    const openedConversations: string[] = [];

    try {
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

      const trigger = host.querySelector<HTMLButtonElement>('.comment-thread__trigger')!;
      // HTML 规范：button 内不能嵌套 div / p。
      expect(trigger.querySelector('div, p')).toBeNull();
      expect(host.querySelector('.comment-thread__excerpt')?.textContent).toBe('请核对 60 次 与 定价页。');
      expect(host.querySelector('.comment-thread__summary')?.textContent).toContain('1 条回复 · Linnya');

      // 由外部设 open=true 时不抢当前焦点。
      outsideButton.focus();
      isOpen.value = true;
      await loadCommentMarkdownRuntime();
      await flush();
      expect(document.activeElement).toBe(outsideButton);

      // 展开态渲染 Markdown 链接、列表、代码和“打开对话”。
      const link = host.querySelector<HTMLAnchorElement>('.comment-markdown a[href]');
      expect(link?.getAttribute('href')).toBe('https://example.com/pricing');
      link?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
      expect(openExternalUrlMock).toHaveBeenCalledExactlyOnceWith('https://example.com/pricing');
      expect(host.querySelectorAll('.comment-markdown ul li').length).toBe(2);
      expect(host.querySelector('.comment-markdown code')?.textContent).toBe('limit = 60');

      const openConvBtn = host.querySelector<HTMLButtonElement>('.comment-thread__link')!;
      openConvBtn.click();
      expect(openedConversations).toEqual(['conv-linnya-1']);

      // 收起后从卡片自己点开，焦点移到 tabindex="-1" 的讨论容器，再按 Esc 回到收起触发按钮。
      isOpen.value = false;
      await flush();
      host.querySelector<HTMLButtonElement>('.comment-thread__trigger')!.click();
      await flush();
      const article = host.querySelector<HTMLElement>('article.comment-thread.is-open')!;
      expect(article.getAttribute('tabindex')).toBe('-1');
      expect(document.activeElement).toBe(article);

      article.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await flush();
      expect(isOpen.value).toBe(false);
      expect(document.activeElement).toBe(host.querySelector<HTMLButtonElement>('.comment-thread__trigger'));
    } finally {
      outsideButton.remove();
    }
  });

  it('回复与修改支持提交锁、失败保留文案、成功清空/关闭，改到一半重挂不丢，以及自己能改/都能删的菜单规则', async () => {
    const replyEvents: CommentReplySubmitEvent[] = [];
    const editEvents: CommentEditSubmitEvent[] = [];
    const deletedIds: string[] = [];
    const open = ref(true);
    const thread = ref(
      makeThread('t1', {
        author: USER,
        body: '原首条内容',
        replies: [
          { id: 'r-agent', author: REVIEW, body: '审阅意见', createdAt: NOW - 60_000 },
        ],
      }),
    );

    const { host, pinia } = mountComponent({
      setup() {
        return () =>
          h(CommentThread, {
            thread: thread.value,
            open: open.value,
            onReply: (event: CommentReplySubmitEvent) => replyEvents.push(event),
            onEdit: (event: CommentEditSubmitEvent) => editEvents.push(event),
            onDelete: (event: CommentDeleteEvent) => deletedIds.push(event.commentId),
          });
      },
    });

    await flush();

    // 1. 回复提交：发送中不重复发 -> 失败保留文字显示“操作失败，请重试。” -> 再次提交成功并清空草稿库。
    const replyInput = host.querySelector<HTMLTextAreaElement>('.comment-thread__composer textarea')!;
    replyInput.value = '马上核对';
    replyInput.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect(useCommentDraftStore(pinia).readDraft('t1')).toBe('马上核对');

    replyInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await nextTick();
    replyInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(replyEvents.length).toBe(1);

    replyEvents[0]!.done({ ok: false, code: 'comment_failed' });
    await nextTick();
    expect(replyInput.value).toBe('马上核对');
    expect(host.querySelector('.comment-composer__error')?.textContent).toBe('操作失败，请重试。');

    replyInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(replyEvents.length).toBe(2);
    replyEvents[1]!.done({ ok: true });
    await nextTick();
    expect(replyInput.value).toBe('');
    expect('t1' in useCommentDraftStore(pinia).drafts).toBe(false);

    // 2. 用户自己写的首条有“修改”“删除”；Agent 回复只有“删除”。
    const moreButtons = host.querySelectorAll<HTMLButtonElement>('button[aria-label="更多操作"]');
    expect(moreButtons.length).toBe(2);

    moreButtons[1]!.click();
    await flush();
    const agentReplyMenuTexts = [...document.querySelectorAll('[role="menuitem"]')].map(el =>
      el.textContent?.trim(),
    );
    expect(agentReplyMenuTexts).toEqual(['删除']);
    document.querySelector<HTMLElement>('[role="menuitem"]')?.click();
    await flush();
    expect(deletedIds).toEqual(['r-agent']);

    moreButtons[0]!.click();
    await flush();
    const activePortal = [...document.querySelectorAll<HTMLElement>('.comment-action-menu__portal')].find(
      el => !el.className.includes('leave'),
    )!;
    const rootMenuItems = [...activePortal.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(rootMenuItems.map(el => el.textContent?.trim())).toEqual(['修改', '删除']);
    rootMenuItems[0]!.click();
    await flush();

    // 原位修改提交成功退出并交回容器焦点；取消直接丢弃草稿。
    const editTextarea = host.querySelector<HTMLTextAreaElement>('.comment-thread__body textarea')!;
    expect(editTextarea.value).toBe('原首条内容');
    editTextarea.value = '临时修改草稿';
    editTextarea.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    // 点到别处收起又打开（换显示方式、滚出视野同理）：改到一半的文字还在。
    open.value = false;
    await flush();
    open.value = true;
    await flush();
    const restoredTextarea = host.querySelector<HTMLTextAreaElement>('.comment-thread__body textarea')!;
    expect(restoredTextarea.value).toBe('临时修改草稿');
    restoredTextarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await flush();
    expect(host.querySelector('.comment-thread__body textarea')).toBeNull();

    // 再次进入修改并提交。
    host.querySelector<HTMLButtonElement>('button[aria-label="更多操作"]')!.click();
    await flush();
    const activePortal2 = [...document.querySelectorAll<HTMLElement>('.comment-action-menu__portal')].find(
      el => !el.className.includes('leave'),
    )!;
    activePortal2.querySelectorAll<HTMLElement>('[role="menuitem"]')[0]!.click();
    await flush();
    const editTextarea2 = host.querySelector<HTMLTextAreaElement>('.comment-thread__body textarea')!;
    expect(editTextarea2.value).toBe('原首条内容');
    editTextarea2.value = '更新后的首条内容';
    editTextarea2.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    editTextarea2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(editEvents.length).toBe(1);
    expect(editEvents[0]!.body).toBe('更新后的首条内容');
    editEvents[0]!.done({ ok: true });
    await nextTick();
    expect(host.querySelector('.comment-thread__body textarea')).toBeNull();
  });

  it('已解决状态显示“重新打开”且隐藏回复框；原文已改动显示划掉原文和原因', async () => {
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
  it('六条收起后两条，点行展开移焦点且不抢外部焦点，切换另一条再切回保留未发送草稿，Esc 归还焦点', async () => {
    const threads = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map(id => makeThread(id));
    const activeId = ref<string | null>(null);
    const outsideButton = document.createElement('button');
    document.body.append(outsideButton);

    try {
      const { host, pinia } = mountComponent({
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

      // 外部打开第 5 条（在收起部分里）自动展开全部，但不抢外部焦点。
      outsideButton.focus();
      activeId.value = 'a5';
      await flush();
      expect(host.querySelector('.comment-group__fold')).toBeNull();
      expect(document.activeElement).toBe(outsideButton);

      // 在第 5 条里写一半回复草稿，切到第 2 条再切回第 5 条，草稿保留。
      const composer5 = host.querySelector<HTMLTextAreaElement>('.comment-group__expanded textarea')!;
      composer5.value = '写到一半的回复';
      composer5.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();

      // 从单行列表自己点第 2 条，焦点移到第 2 条的展开容器。
      host.querySelector<HTMLButtonElement>('.comment-group__row[data-thread-id="a2"]')!.click();
      await flush();
      expect(activeId.value).toBe('a2');
      const expandedArticle = host.querySelector<HTMLElement>('.comment-group__expanded article.comment-thread')!;
      expect(document.activeElement).toBe(expandedArticle);

      // 切回第 5 条，草稿仍在。
      host.querySelector<HTMLButtonElement>('.comment-group__row[data-thread-id="a5"]')!.click();
      await flush();
      const restoredComposer5 = host.querySelector<HTMLTextAreaElement>('.comment-group__expanded textarea')!;
      expect(restoredComposer5.value).toBe('写到一半的回复');

      // 清空文字后草稿键自动删除。
      restoredComposer5.value = '';
      restoredComposer5.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      expect('a5' in useCommentDraftStore(pinia).drafts).toBe(false);

      // 按 Esc 收起第 5 条，焦点回到第 5 条单行。
      const article5 = host.querySelector<HTMLElement>('.comment-group__expanded article.comment-thread')!;
      article5.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await flush();
      expect(activeId.value).toBeNull();
      const row5 = host.querySelector<HTMLButtonElement>('.comment-group__row[data-thread-id="a5"]')!;
      expect(document.activeElement).toBe(row5);
    } finally {
      outsideButton.remove();
    }
  });
});

describe('CommentList', () => {
  it('双页签与条数、内容已删除置底且不发 reveal、换页保留草稿、批量解决、空态与 200 条列表', async () => {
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

    // 点原文那一行和点卡片都能打开，各只定位一次；焦点移到展开容器，Esc 回到原条目。
    const openedItem = () => host.querySelector<HTMLElement>('[data-thread-id="open-1"].is-open');
    for (const target of ['.comment-quote', '.comment-thread__trigger']) {
      revealed.length = 0;
      host.querySelector<HTMLElement>(`[data-thread-id="open-1"] ${target}`)!.click();
      await flush();
      expect(activeId.value, target).toBe('open-1');
      expect(revealed, target).toEqual(['open-1']);
      expect(document.activeElement, target).toBe(openedItem());
      if (target === '.comment-thread__trigger') break;
      openedItem()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await flush();
      expect(document.activeElement).toBe(host.querySelector('[data-thread-id="open-1"] .comment-thread__trigger'));
    }

    // 写一半草稿，切到已解决页再切回未解决页，草稿仍在。
    const open1Composer = host.querySelector<HTMLTextAreaElement>('[data-thread-id="open-1"] textarea')!;
    open1Composer.value = '列表页未发送草稿';
    open1Composer.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();

    tabButtons[1]!.click();
    await nextTick();
    expect(host.querySelector('.comment-list__footer')).toBeNull();
    expect(host.querySelectorAll('.comment-list__item').length).toBe(1);

    tabButtons[0]!.click();
    await flush();
    expect(host.querySelector<HTMLTextAreaElement>('[data-thread-id="open-1"] textarea')?.value).toBe(
      '列表页未发送草稿',
    );

    // 点内容已删除项展开但不发 reveal。
    host.querySelector<HTMLButtonElement>('[data-thread-id="del-1"] .comment-thread__trigger')!.click();
    await flush();
    expect(activeId.value).toBe('del-1');
    expect(revealed).toEqual(['open-1']);

    // 批量解决按钮。
    const batchButton = host.querySelector<HTMLButtonElement>('.comment-list__footer button')!;
    expect(batchButton.textContent?.trim()).toBe('把 Agent 已回复的 1 条标为已解决');
    batchButton.click();
    expect(batchResolved).toEqual([['open-1']]);

    // 切换英文文案与空态。
    useLocalizationStore(pinia).setCurrentLocale('en-US');
    await nextTick();
    expect(host.querySelector('.comment-list')?.getAttribute('aria-label')).toBe('Comments');

    tabButtons[1]!.click();
    threads.value = [];
    await nextTick();
    expect(host.querySelector('.comment-list__empty')?.textContent?.trim()).toBe('No resolved comments.');

    // 200 条直接渲染完整列表（实测无虚拟列表即可满帧）。
    tabButtons[0]!.click();
    threads.value = Array.from({ length: 200 }, (_, i) => makeThread(`bulk-${i + 1}`));
    await flush();
    expect(host.querySelectorAll('.comment-list__item').length).toBe(200);
  });

  it('Esc 先收起眼前展开的，再关列表；展开的那条在另一个页签时直接关；一条被解决后焦点留在列表里', async () => {
    const activeId = ref<string | null>(null);
    let closes = 0;
    const threads = ref<DocumentCommentThread[]>([makeThread('e1'), makeThread('e2')]);

    const { host } = mountComponent({
      setup() {
        return () =>
          h(CommentList, {
            threads: threads.value,
            activeThreadId: activeId.value,
            'onUpdate:activeThreadId': (id: string | null) => {
              activeId.value = id;
            },
            onClose: () => {
              closes += 1;
            },
          });
      },
    });
    const aside = host.querySelector<HTMLElement>('aside.comment-list')!;
    const [unresolvedTab, resolvedTab] = host.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    const open = async (id: string) => {
      host.querySelector<HTMLButtonElement>(`[data-thread-id="${id}"] .comment-thread__trigger`)!.click();
      await flush();
      expect(activeId.value).toBe(id);
    };
    const pressEscape = async (target: Element) => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await flush();
    };

    // 焦点在展开的那条里，或者已经移到别处（页签上），第一次 Esc 都只收起它。
    for (const focus of [() => host.querySelector('[data-thread-id="e1"].is-open')!, () => unresolvedTab!]) {
      await open('e1');
      await pressEscape(focus());
      expect([activeId.value, closes]).toEqual([null, 0]);
    }
    await pressEscape(aside);
    expect(closes).toBe(1);

    // 展开着一条就切到另一个页签：眼前没有可收起的，直接关列表。
    await open('e1');
    resolvedTab!.click();
    await flush();
    await pressEscape(resolvedTab!);
    expect(closes).toBe(2);

    unresolvedTab!.click();
    await flush();
    const resolveButton = host.querySelector<HTMLButtonElement>('[data-thread-id="e1"] .comment-thread__tools button')!;
    resolveButton.focus();
    activeId.value = null;
    threads.value = [makeThread('e1', { resolvedAt: NOW }), makeThread('e2')];
    await flush();
    expect(document.activeElement).toBe(aside);
  });

  it('多位作者时显示按作者筛选下拉：影响双页签条数/内容/空态与两个批量操作，三种情况自动回到全部，Esc 先关下拉再关列表', async () => {
    const logicA: DocumentCommentAuthor = {
      kind: 'agent',
      agentId: 'logicCheck',
      name: '逻辑检查',
      conversationId: null,
    };
    const logicRenamed: DocumentCommentAuthor = {
      kind: 'agent',
      agentId: 'logicCheck',
      name: '旧逻辑名',
      conversationId: null,
    };
    const structure: DocumentCommentAuthor = {
      kind: 'agent',
      agentId: 'structure',
      name: '结构梳理',
      conversationId: null,
    };
    const activeId = ref<string | null>(null);
    let closes = 0;
    const batchResolved: (readonly string[])[] = [];
    const handedOver: { readonly threadIds: readonly string[]; readonly agentId: string }[] = [];

    const threads = ref<DocumentCommentThread[]>([makeThread('solo-1', { author: USER })]);
    const agents = {
      choices: [{ agentId: 'default', name: 'Linnya Agent', isDefault: true }],
      modelForAgent: () => ({ modelId: 'm1', reasoningEffort: null }),
      modelMissingText: '无模型',
      nameAgent: () => 'Linnya Agent',
    };
    const agentRuns = ref(new Map());

    const { host } = mountComponent({
      setup() {
        return () =>
          h(CommentList, {
            threads: threads.value,
            activeThreadId: activeId.value,
            agents,
            agentRuns: agentRuns.value,
            'onUpdate:activeThreadId': (id: string | null) => {
              activeId.value = id;
            },
            onClose: () => {
              closes += 1;
            },
            onResolveAgentReplied: (ids: readonly string[]) => batchResolved.push(ids),
            onHandOver: (payload: { readonly threadIds: readonly string[]; readonly agentId: string }) => {
              handedOver.push(payload);
            },
          });
      },
    });

    // 只有一位作者时不出现下拉。
    expect(host.querySelector('.comment-list__author-filter')).toBeNull();

    // 改为三位作者：我（2条未解决，其中1条 Agent 已回复）、逻辑检查（按 agentId 合并两条：1 未解决 + 1 已解决）、结构梳理（1 未解决）。
    threads.value = [
      makeThread('u-replied', {
        author: USER,
        replies: [{ id: 'r1', author: LINNYA, body: '已改好', createdAt: NOW - 5000 }],
      }),
      makeThread('logic-1', {
        author: logicA,
        replies: [{ id: 'r2', author: USER, body: '帮我改一下', createdAt: NOW - 4000 }],
      }),
      makeThread('u-open', { author: USER }),
      makeThread('logic-done', { author: logicRenamed, resolvedAt: NOW - 3000 }),
      makeThread('struct-1', {
        author: structure,
        replies: [{ id: 'r3', author: LINNYA, body: '建议调整顺序', createdAt: NOW - 2000 }],
      }),
    ];
    await flush();

    const trigger = host.querySelector<HTMLButtonElement>('.comment-list__author-filter button')!;
    expect(trigger).toBeTruthy();
    expect(trigger.tabIndex).toBeGreaterThanOrEqual(0);
    expect(trigger.textContent?.trim()).toBe('全部作者');

    const readOpenOptions = () => [
      ...document.querySelectorAll<HTMLElement>(
        '.custom-select__options:not(.linnya-dropdown-leave-active) [role="option"]',
      ),
    ];

    // 打开下拉，检查顺序和条数，且 Esc 先关下拉不关列表。
    trigger.click();
    await flush();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const options = readOpenOptions();
    expect(options.map(el => [
      el.querySelector('.option-label')?.textContent?.trim(),
      el.querySelector('.comment-list__author-count')?.textContent?.trim(),
    ])).toEqual([
      ['全部作者', '5'],
      ['我', '2'],
      ['逻辑检查', '2'],
      ['结构梳理', '1'],
    ]);

    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await flush();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(closes).toBe(0);

    // 再次按 Esc 才关列表。
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await flush();
    expect(closes).toBe(1);

    // 选中“逻辑检查”：未解决 1 条、已解决 1 条；“交给 Agent 处理”只有 logic-1，“标为已解决”不出现。
    trigger.click();
    await flush();
    readOpenOptions()[2]!.click();
    await flush();
    const [unresolvedTab, resolvedTab] = host.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect(unresolvedTab?.textContent).toContain('1');
    expect(resolvedTab?.textContent).toContain('1');
    expect([...host.querySelectorAll<HTMLElement>('.comment-list__item')].map(el => el.dataset.threadId)).toEqual([
      'logic-1',
    ]);

    // 批量“交给 Agent 处理”只交 logic-1。
    const handOverBtn = host.querySelector<HTMLButtonElement>('.comment-list__footer button')!;
    expect(handOverBtn.textContent?.trim()).toBe('交给 Agent 处理 1 条');
    handOverBtn.click();
    await flush();
    document.querySelector<HTMLElement>('.comment-agent-menu__portal [role="menuitem"]')!.click();
    await flush();
    expect(handedOver).toEqual([{ threadIds: ['logic-1'], agentId: 'default' }]);

    // 选中“结构梳理”：未解决 1 条（Agent 已回复）、已解决 0 条显示空态；批量解决只处理 struct-1。
    trigger.click();
    await flush();
    readOpenOptions()[3]!.click();
    await flush();
    expect(unresolvedTab?.textContent).toContain('1');
    expect(resolvedTab?.textContent).toContain('0');
    const resolveBtn = host.querySelector<HTMLButtonElement>('.comment-list__footer button')!;
    expect(resolveBtn.textContent?.trim()).toBe('把 Agent 已回复的 1 条标为已解决');
    resolveBtn.click();
    expect(batchResolved).toEqual([['struct-1']]);

    resolvedTab!.click();
    await flush();
    expect(host.querySelector('.comment-list__empty')?.textContent?.trim()).toBe('暂无已解决的评论。');

    // 从正文点中筛选之外的评论（u-open）-> 自动回到“全部作者”并切到对应页签滚动。
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function () {
      if (this instanceof HTMLElement && this.dataset.threadId) scrolled.push(this.dataset.threadId);
    };
    activeId.value = 'u-open';
    await flush();
    expect(trigger.textContent?.trim()).toBe('全部作者');
    expect(unresolvedTab?.getAttribute('aria-selected')).toBe('true');
    expect(scrolled).toContain('u-open');

    // 选中“结构梳理”后删除它的评论 -> 所选作者没有评论了自动回到“全部作者”。
    trigger.click();
    await flush();
    readOpenOptions()[3]!.click();
    await flush();
    expect(trigger.textContent?.trim()).toBe('结构梳理');
    threads.value = threads.value.filter(item => item.id !== 'struct-1');
    await flush();
    expect(trigger.textContent?.trim()).toBe('全部作者');
    expect(unresolvedTab?.textContent).toContain('3');
  });
});

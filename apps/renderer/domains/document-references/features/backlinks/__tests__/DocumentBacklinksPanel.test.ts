// @vitest-environment jsdom
import { createApp, h, nextTick } from 'vue';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DocumentBacklinkOccurrences, DocumentReferencePresentation } from '@app/schemas';
import { useLocalizationStore } from '@/app/localization';
import DocumentBacklinksPanel from '../ui/DocumentBacklinksPanel.vue';

const presentations = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('@plugin/renderer/documentReferences', () => ({ readDocumentReference: presentations.read }));
const mutations = vi.hoisted(() => ({ notify: (_event: { readonly type: string }): void => undefined }));
vi.mock('@shared/ipc/workspaceMutationSubscription', () => ({
  subscribeToWorkspaceMutation(listener: (event: { readonly type: string }) => void) {
    mutations.notify = listener;
    return () => { mutations.notify = () => undefined; };
  },
}));

const context = (before: string, hit: string, after: string) => ({ before, hit, after });
const row = { sourceNodeType: 'document', state: 'confirmed' as const, referenceCount: 1, pendingRemoval: false };
/** 预览里的场景：三篇 Markdown 来源（其中一处待删除、一处待接受），一块画布整篇一行，两处只写了名字。 */
const listed: DocumentBacklinkOccurrences = {
  documentCount: 4,
  references: [
    { ...row, sourceDocumentId: 'weekly', sourceTitle: '采购周报.md', referenceId: 'r-weekly', blockId: 'b-weekly', section: '本周结论', context: context('原话出处 ', '供应商访谈纪要 › 一、背景', '') },
    { ...row, sourceDocumentId: 'review', sourceTitle: '三月复盘.md', referenceId: 'r-review-1', blockId: 'b-review-1', section: '供应商', context: context('交期数据引自 ', '供应商访谈纪要 › 对比', '，Delta 最短 10 天。') },
    { ...row, sourceDocumentId: 'review', sourceTitle: '三月复盘.md', referenceId: 'r-review-2', blockId: 'b-review-2', section: '风险', context: context('北辰的批量交期见 ', '供应商访谈纪要', '，需要提前下单。'), pendingRemoval: true },
    { ...row, sourceDocumentId: 'board', sourceTitle: '选型白板', sourceNodeType: 'canvas', referenceId: null, referenceCount: 2, blockId: null, section: null, context: null },
    { ...row, state: 'pending', sourceDocumentId: 'draft', sourceTitle: '季度汇报草稿.md', referenceId: 'r-draft', blockId: 'b-draft', section: '采购', context: context('本季度供应商选择的依据见 ', '供应商访谈纪要', '。') },
  ],
  mentions: [
    { sourceDocumentId: 'notes', sourceTitle: '会议记录 12-03.md', sourceNodeType: 'document', blockId: 'b-notes', ordinal: 1, section: null, context: context('上次的', '供应商访谈纪要', '里说北辰交期偏长。'), linkable: true },
    { sourceDocumentId: 'draft', sourceTitle: '季度汇报草稿.md', sourceNodeType: 'document', blockId: 'b-draft', ordinal: 0, section: '采购', context: context('参考了', '供应商访谈纪要', '。'), linkable: false },
  ],
  mentionPhrase: '供应商访谈纪要',
  mentionsTruncated: false,
};
const available = (documentId: string, title: string, nodeType = 'document'): DocumentReferencePresentation => ({ documentId, status: 'available', title, nodeType, path: `/${title}` });

let occurrences = vi.fn(async (): Promise<unknown> => listed);
let linkMention = vi.fn(async (): Promise<unknown> => ({ status: 'linked' }));
beforeEach(() => {
  occurrences = vi.fn(async (): Promise<unknown> => listed);
  linkMention = vi.fn(async (): Promise<unknown> => ({ status: 'linked' }));
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: { 'document-references:occurrences': occurrences, 'document-references:link-mention': linkMention },
  });
  presentations.read.mockImplementation(async ({ documentId }: { documentId: string }) =>
    documentId === 'target' ? available('target', '供应商访谈纪要.md') : available(documentId, `${documentId}.md`));
});
afterEach(() => { document.body.innerHTML = ''; vi.clearAllMocks(); });

function mountPanel() {
  const host = document.createElement('div');
  document.body.append(host);
  const pinia = createPinia();
  const openOccurrence = vi.fn(async () => undefined);
  const app = createApp({
    render: () => h(DocumentBacklinksPanel, { projectId: 'project', documentId: 'target', readIcon: () => () => h('svg'), openOccurrence }),
  }).use(pinia);
  app.mount(host);
  return { app, pinia, openOccurrence };
}
const groups = () => Array.from(document.querySelectorAll<HTMLElement>('.document-backlinks-group'));
const rowsOf = (kind: string) => Array.from(document.querySelectorAll<HTMLElement>(`[data-group=${kind}] li`));
const text = (element: Element | undefined) => element?.textContent?.replace(/\s+/gu, ' ').trim() ?? '';
/** 一行的三部分：来源名、所在小节、前后文（或处数）。 */
const parts = (row: Element) => ['.document-backlinks-title', '.document-backlinks-source small', '.document-backlinks-context']
  .map(selector => text(row.querySelector(selector) ?? undefined));

it('按处分组列出：正式引用带小节和前后一句并标出待删除，待接受说明去哪里接受，可能提及只画下划线；切换语言跟着变', async () => {
  const { app, pinia } = mountPanel();
  try {
    await vi.waitFor(() => expect(groups()).toHaveLength(3));
    expect(text(document.querySelector('.document-backlinks-toolbar p') ?? undefined)).toBe('4 个文档中的 6 处引用，另有 2 处可能提及');
    expect(groups().map(group => text(group.querySelector('h3') ?? undefined))).toEqual(['正式引用5', '待接受1', '可能提及2']);

    const [weekly, , removal, board] = rowsOf('confirmed');
    expect(parts(weekly)).toEqual(['采购周报.md', '· 本周结论', '原话出处 供应商访谈纪要 › 一、背景']);
    expect(weekly.querySelector('mark')?.textContent).toBe('供应商访谈纪要 › 一、背景');
    expect(removal.querySelector('.document-backlinks-tag')?.textContent).toBe('待删除');
    expect(parts(board)).toEqual(['选型白板', '', '2 处引用']);
    expect(text(document.querySelector('[data-group=pending] .document-backlinks-note') ?? undefined)).toBe('Agent 提议新增的引用，在“季度汇报草稿.md”中接受后生效为正式引用。');

    const [linkable, blocked] = rowsOf('mentions');
    expect(linkable.querySelector('mark')?.classList.contains('is-plain')).toBe(true);
    expect(linkable.querySelector<HTMLButtonElement>('.document-backlinks-action')?.disabled).toBe(false);
    expect(blocked.querySelector<HTMLButtonElement>('.document-backlinks-action')?.disabled).toBe(true);
    expect(text(blocked)).toContain('该段落存在待处理修订，处理后才能设为引用');

    useLocalizationStore(pinia).setCurrentLocale('en-US');
    await nextTick();
    expect(document.body.textContent).toContain('6 references in 4 documents, plus 2 possible mentions');
    expect(text(groups()[0].querySelector('h3') ?? undefined)).toBe('References5');
  } finally {
    app.unmount();
  }
});

it('点一行跳到来源里的那一处并带上回到本文档；来源已不可打开时不跳只提示', async () => {
  const { app, openOccurrence } = mountPanel();
  try {
    await vi.waitFor(() => expect(groups()).toHaveLength(3));
    const returnTo = { documentId: 'target', projectId: 'project', title: '供应商访谈纪要.md', nodeType: 'document' };
    rowsOf('confirmed')[0].querySelector('button')?.click();
    await vi.waitFor(() => expect(openOccurrence).toHaveBeenCalledTimes(1));
    expect(openOccurrence).toHaveBeenLastCalledWith({
      projectId: 'project', document: { documentId: 'weekly', title: 'weekly.md', nodeType: 'document' },
      blockId: 'b-weekly', hit: { kind: 'reference', referenceId: 'r-weekly' }, returnTo,
    });
    // 待接受的引用不在正文里，只定位那一块；可能提及按名字数第几处。
    rowsOf('pending')[0].querySelector('button')?.click();
    await vi.waitFor(() => expect(openOccurrence).toHaveBeenCalledTimes(2));
    expect(openOccurrence).toHaveBeenLastCalledWith(expect.objectContaining({ blockId: 'b-draft', hit: null }));
    rowsOf('mentions')[0].querySelector('button')?.click();
    await vi.waitFor(() => expect(openOccurrence).toHaveBeenCalledTimes(3));
    expect(openOccurrence).toHaveBeenLastCalledWith(expect.objectContaining({ blockId: 'b-notes', hit: { kind: 'mention', phrase: '供应商访谈纪要', ordinal: 1 } }));
    rowsOf('confirmed')[3].querySelector('button')?.click();
    await vi.waitFor(() => expect(openOccurrence).toHaveBeenCalledTimes(4));
    expect(openOccurrence).toHaveBeenLastCalledWith(expect.objectContaining({ document: { documentId: 'board', title: 'board.md', nodeType: 'document' }, blockId: null, hit: null }));

    presentations.read.mockResolvedValueOnce({ documentId: 'review', status: 'deleted', title: null, nodeType: null, path: null });
    rowsOf('confirmed')[1].querySelector('button')?.click();
    await vi.waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toContain('引用列表或来源文档暂不可用'));
    expect(openOccurrence).toHaveBeenCalledTimes(4);
  } finally {
    app.unmount();
  }
});

it('设为引用：进行中按钮全部禁用，成功后重读列表；那处文字已改时说明原因并刷新', async () => {
  const { app } = mountPanel();
  try {
    await vi.waitFor(() => expect(groups()).toHaveLength(3));
    let finish: (value: unknown) => void = () => undefined;
    linkMention.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    rowsOf('mentions')[0].querySelector<HTMLButtonElement>('.document-backlinks-action')?.click();
    await nextTick();
    expect(linkMention).toHaveBeenCalledWith({ projectId: 'project', documentId: 'target', sourceDocumentId: 'notes', blockId: 'b-notes', ordinal: 1 });
    expect(rowsOf('mentions')[0].querySelector<HTMLButtonElement>('.document-backlinks-action')?.disabled).toBe(true);
    const linked: DocumentBacklinkOccurrences = { ...listed, mentions: listed.mentions.slice(1) };
    occurrences.mockResolvedValueOnce(linked);
    finish({ status: 'linked' });
    await vi.waitFor(() => expect(rowsOf('mentions')).toHaveLength(1));
    expect(occurrences).toHaveBeenCalledTimes(2);
    expect(document.querySelector('.document-backlinks-alert')).toBeNull();

    occurrences.mockResolvedValue(listed);
    linkMention.mockResolvedValueOnce({ status: 'mention_changed' });
    mutations.notify({ type: 'workspace.document.updated' });
    await vi.waitFor(() => expect(rowsOf('mentions')).toHaveLength(2));
    rowsOf('mentions')[0].querySelector<HTMLButtonElement>('.document-backlinks-action')?.click();
    await vi.waitFor(() => expect(text(document.querySelector('.document-backlinks-alert') ?? undefined)).toBe('该处文本已变更，列表已刷新。'));
    expect(occurrences).toHaveBeenCalledTimes(4);
  } finally {
    app.unmount();
  }
});

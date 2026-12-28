// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentCommentAuthor } from '@app/schemas';
import { useLocalizationStore } from '@/app/localization';
import { CommentThread } from '@/domains/comments';
import { createApp, h } from 'vue';
import { useReviewStore } from '@/domains/editor/features/Review';
import { ensureEditorLocalizationRegistered } from '@/domains/editor/orchestration/ensureEditorLocalizationRegistered';
import { useCommentAuthorName } from './useCommentAuthorName';

vi.mock('@/app/plugins/composables', () => ({
  useConversationAgentChoices: () => ({
    value: [
      {
        agentId: 'research_v1',
        name: '研究',
        nameKey: null,
        pillText: '研究',
        pillTextKey: null,
        disabled: false,
        menuHidden: false,
      },
    ],
  }),
}));

vi.mock('@/app/plugins/enabledPluginsStore', () => ({
  useEnabledPluginsStore: () => ({ states: [] }),
}));

vi.mock('@/app/plugins/functions/pluginContributionPresentation', () => ({
  resolveConversationAgentChoiceTextPresentation: (choice: { pillText: string }) => ({
    pillText: choice.pillText,
  }),
}));

vi.mock('@/domains/conversation/features/agent-choice', () => ({
  listRetiredConversationAgentNames: () => [],
}));

describe('useCommentAuthorName', () => {
  let pinia = createPinia();

  beforeEach(() => {
    ensureEditorLocalizationRegistered();
    pinia = createPinia();
    setActivePinia(pinia);
    useLocalizationStore().setCurrentLocale('zh-CN');
  });

  function renderName(author: DocumentCommentAuthor): string {
    const resolver = useCommentAuthorName();
    const host = document.createElement('div');
    const app = createApp({
      render: () => h(CommentThread, {
        thread: {
          id: 't1',
          author,
          body: '审阅意见',
          createdAt: Date.UTC(2026, 11, 22, 12, 0),
          target: { part: 'b1', quote: null, label: '段落', excerpt: '正文' },
          anchor: 'current',
          resolvedAt: null,
          replies: [],
        },
        nameAuthor: resolver.value,
      }),
    }).use(pinia);
    app.mount(host);
    const text = host.querySelector('.comment-thread__author')?.textContent?.trim() ?? '';
    app.unmount();
    return text;
  }

  it('内置审阅角色按当前语言显示角色名，不是默认名也不是编号', () => {
    expect(renderName({ kind: 'agent', agentId: 'logicCheck', name: 'logicCheck', conversationId: null })).toBe('逻辑检查');
    expect(renderName({ kind: 'agent', agentId: 'structure', name: 'Linnya', conversationId: null })).toBe('结构梳理');
    expect(renderName({ kind: 'agent', agentId: 'polish', name: 'polish', conversationId: null })).toBe('文本润色');

    useLocalizationStore().setCurrentLocale('en-US');
    expect(renderName({ kind: 'agent', agentId: 'logicCheck', name: '逻辑检查', conversationId: null })).toBe('Logic check');
    expect(renderName({ kind: 'agent', agentId: 'structure', name: '结构梳理', conversationId: null })).toBe('Structure review');
    expect(renderName({ kind: 'agent', agentId: 'polish', name: '文本润色', conversationId: null })).toBe('Text polish');
  });

  it('自建审阅角色优先用当前角色名，认不出时用评论里存下来的名字', () => {
    const reviewStore = useReviewStore();
    reviewStore.appendCustomAgent({
      id: 'custom-reviewer-1',
      name: '技术审稿',
      systemPrompt: 'prompt',
      knowledge: '',
      isCustom: true,
    });

    expect(renderName({
      kind: 'agent',
      agentId: 'custom-reviewer-1',
      name: '旧技术审稿',
      conversationId: null,
    })).toBe('技术审稿');

    expect(renderName({
      kind: 'agent',
      agentId: 'deleted-custom-reviewer',
      name: '法务审核',
      conversationId: null,
    })).toBe('法务审核');
  });

  it('旧评论缺少编号但有角色名时显示存下来的名字；两样都没有时显示默认 Agent 名字', () => {
    expect(renderName({
      kind: 'agent',
      agentId: null,
      name: '产品审稿',
      conversationId: null,
    })).toBe('产品审稿');

    expect(renderName({
      kind: 'agent',
      agentId: null,
      name: 'Linnya',
      conversationId: null,
    })).toBe('Linnya Agent');

    expect(renderName({
      kind: 'agent',
      agentId: null,
      name: '',
      conversationId: null,
    })).toBe('Linnya Agent');

    expect(renderName({
      kind: 'agent',
      agentId: 'unknown-without-name',
      name: '',
      conversationId: null,
    })).toBe('Linnya Agent');
  });
});

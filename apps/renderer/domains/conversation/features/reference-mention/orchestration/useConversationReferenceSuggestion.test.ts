// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { computed, defineComponent, nextTick, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import {
  clearConversationReferenceProvidersForTest,
  registerConversationReferenceProvider,
} from '../../composer-references';
import { AgentMentionNode } from '../../composer-editor';
import {
  registerUserAgentDirectoryPort,
  type UserAgentEntry,
} from '../../user-agents';
import { useConversationReferenceSuggestion } from './useConversationReferenceSuggestion';

describe('useConversationReferenceSuggestion（插话与输入扩展期间不出现 Agent）', () => {
  let editor: Editor | null = null;

  beforeEach(() => {
    setActivePinia(createPinia());
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
    const agents = ref<readonly UserAgentEntry[]>([
      {
        agentId: 'custom:review',
        name: '审稿',
        description: '给文章挑毛病',
        icon: { kind: 'text', text: '审' },
        color: { background: 'rose', tone: 'soft', glyph: null },
        projectIds: [],
        model: { kind: 'inherit' },
        permissionCap: 'inherit',
      },
    ]);
    registerUserAgentDirectoryPort({
      agents: computed(() => agents.value),
      ready: computed(() => true),
      projects: computed(() => []),
      resolveDeletedAgentName: async () => null,
    });
    registerConversationReferenceProvider({
      pluginId: 'test',
      id: 'documents',
      query: async () => [{
        id: 'doc-1',
        label: '发布稿.md',
        icon: defineComponent({ render: () => null }),
      }],
      resolveReference: candidate => ({ kind: 'document', text: candidate.label, preview: candidate.label }),
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    editor?.destroy();
    editor = null;
    clearConversationReferenceProvidersForTest();
    registerUserAgentDirectoryPort(null);
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it('插话或扩展接管（canMentionAgents 为 false）时 @ 列表只出现文档，不出现 Agent', async () => {
    const canMentionAgents = ref(false);
    const suggestion = useConversationReferenceSuggestion({
      canUseReferences: () => true,
      canMentionAgents: () => canMentionAgents.value,
      getCurrentProjectId: () => null,
      getActiveAgentId: () => null,
      onMaxAgentsReached: () => {},
      message: key => key,
    });
    const element = document.createElement('div');
    document.body.append(element);
    editor = new Editor({
      element,
      extensions: [Document, Paragraph, Text, AgentMentionNode, suggestion.editorExtension],
    });
    vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ left: 0, right: 0, top: 0, bottom: 0 });

    editor.commands.insertContent('@');
    await vi.waitFor(() => {
      const options = [...document.querySelectorAll('[role="option"]')].map(el => el.textContent?.trim());
      expect(options).toEqual(['发布稿.md']);
    });
    await nextTick();
    expect(document.body.textContent).not.toContain('审稿');
  });
});

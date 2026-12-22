import { Extension, type Editor, type Range } from '@tiptap/core';
import Suggestion from '@tiptap/suggestion';
import { PluginKey } from '@tiptap/pm/state';
import { createSuggestionPopupRenderer } from '@/shared/suggestion-popup';
import type {
  ConversationMentionEntry,
  ConversationMentionMenuNode,
} from '../definitions/conversationReferenceSuggestion';
import ConversationReferenceSuggestionView from '../ui/ConversationReferenceSuggestionView.vue';

const referenceSuggestionPluginKey = new PluginKey('conversationReferenceSuggestion');

export interface ConversationReferenceSuggestionSelectContext {
  readonly editor: Editor;
  readonly range: Range;
}

export interface ConversationReferenceSuggestionExtensionOptions {
  readonly canStart: () => boolean;
  readonly query: (keyword: string) => Promise<ConversationMentionMenuNode[]>;
  readonly select: (
    item: ConversationMentionEntry,
    context: ConversationReferenceSuggestionSelectContext,
  ) => void;
  /** 候选是否接管键盘；没有匹配时为 false，回车仍按输入框的规则发送。 */
  readonly onOpenChange: (isOpen: boolean) => void;
}

export function createConversationReferenceSuggestionExtension(
  options: ConversationReferenceSuggestionExtensionOptions,
) {
  return Extension.create({
    name: 'conversationReferenceSuggestion',

    addProseMirrorPlugins() {
      let latestQueryId = 0;
      let latestItems: ConversationMentionMenuNode[] = [];

      return [Suggestion<ConversationMentionMenuNode, ConversationMentionEntry>({
        editor: this.editor,
        pluginKey: referenceSuggestionPluginKey,
        char: '@',
        startOfLine: false,
        allowSpaces: false,
        allowedPrefixes: null,
        allow: () => options.canStart(),
        items: async ({ query }) => {
          const queryId = latestQueryId + 1;
          latestQueryId = queryId;
          try {
            const items = await options.query(query);
            if (queryId === latestQueryId) latestItems = items;
            return latestItems;
          } catch (error: unknown) {
            console.error('[conversationReferenceSuggestion] 候选查询失败', {
              keyword: query,
              error: error instanceof Error ? error.message : String(error),
            });
            if (queryId === latestQueryId) latestItems = [];
            return latestItems;
          }
        },
        render: createSuggestionPopupRenderer({
          menu: ConversationReferenceSuggestionView,
          pluginKey: referenceSuggestionPluginKey,
          onOpenChange: options.onOpenChange,
        }),
        command: ({ editor, range, props }) => {
          options.select(props, { editor, range });
        },
      })];
    },
  });
}

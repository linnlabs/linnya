import { readonly, ref } from 'vue';
import { useCustomAgentLocalization } from '@/domains/custom-agents';
import {
  readConversationReferenceProviders,
  useComposerReferences,
} from '../../composer-references';
import { AGENT_MENTION_NODE_NAME, extractMentionedAgentsFromEditor } from '../../composer-editor';
import { findUserAgentDirectoryPort } from '../../user-agents';
import type { ConversationMessageResolver } from '../../../definitions/conversationMessages';
import { createConversationReferenceSuggestionExtension } from '../extension/ConversationReferenceSuggestionExtension';
import { buildAgentMentionList, canAddMentionedAgent } from '../functions/buildAgentMentionList';
import {
  hasAvailableConversationReferenceProvider,
  queryConversationReferenceSuggestions,
} from './queryConversationReferenceSuggestions';

const REFERENCE_SUGGESTION_LIMIT = 20;

export interface ConversationReferenceSuggestionAvailability {
  readonly canUseReferences: () => boolean;
  /** 插话与输入扩展接管期间不展示 Agent，只留文档。 */
  readonly canMentionAgents: () => boolean;
  readonly getCurrentProjectId: () => string | null;
  readonly getActiveAgentId: () => string | null;
  readonly onMaxAgentsReached: () => void;
  readonly message: ConversationMessageResolver;
}

export function useConversationReferenceSuggestion(
  availability: ConversationReferenceSuggestionAvailability,
) {
  const composerReferences = useComposerReferences();
  const userAgentDirectory = findUserAgentDirectoryPort();
  const { customAgentMessage } = useCustomAgentLocalization();
  const isOpen = ref(false);

  const readMentionLabels = () => ({
    thisProjectGroup: availability.message('conversation.input.mention.thisProjectGroup'),
    allProjectsGroup: availability.message('conversation.input.mention.allProjectsGroup'),
    otherProjectsSubmenu: availability.message('conversation.input.mention.otherProjectsSubmenu'),
    projectAgentsSubmenu: availability.message('conversation.input.mention.projectAgentsSubmenu'),
    documentsGroup: availability.message('conversation.input.mention.documentsGroup'),
    projectSeparator: customAgentMessage('customAgents.projectSeparator'),
  });

  const editorExtension = createConversationReferenceSuggestionExtension({
    canStart: () => {
      const hasAgents = availability.canMentionAgents()
        && userAgentDirectory.agents.value.some(
          agent => agent.agentId !== availability.getActiveAgentId(),
        );
      const hasDocuments = availability.canUseReferences()
        && hasAvailableConversationReferenceProvider(readConversationReferenceProviders());
      return hasAgents || hasDocuments;
    },
    query: async (keyword) => {
      const documents = availability.canUseReferences()
        ? await queryConversationReferenceSuggestions(
            readConversationReferenceProviders(),
            keyword,
            REFERENCE_SUGGESTION_LIMIT,
          )
        : [];
      const agents = availability.canMentionAgents() ? userAgentDirectory.agents.value : [];
      return buildAgentMentionList({
        agents,
        currentProjectId: availability.getCurrentProjectId(),
        projects: userAgentDirectory.projects.value,
        query: keyword,
        activeAgentId: availability.getActiveAgentId(),
        documents,
        labels: readMentionLabels(),
      });
    },
    select: (entry, { editor, range }) => {
      if (entry.kind === 'document') {
        editor.chain().focus().deleteRange(range).run();
        composerReferences.addReference(entry.reference.provider.resolveReference(entry.reference.candidate));
        return;
      }

      const alreadyMentionedIds = extractMentionedAgentsFromEditor(editor).map(item => item.agent_id);
      if (!canAddMentionedAgent(alreadyMentionedIds, entry.agent.agentId)) {
        editor.chain().focus().deleteRange(range).run();
        availability.onMaxAgentsReached();
        return;
      }

      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent([
          {
            type: AGENT_MENTION_NODE_NAME,
            attrs: {
              agentId: entry.agent.agentId,
              name: entry.agent.name,
            },
          },
          { type: 'text', text: ' ' },
        ])
        .run();
    },
    onOpenChange: value => {
      isOpen.value = value;
    },
  });

  return {
    isOpen: readonly(isOpen),
    editorExtension,
  };
}

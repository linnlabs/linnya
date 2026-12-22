<template>
  <SuggestionPopup
    class="conversation-reference-suggestion"
    :client-rect="clientRect"
    @dismiss="emit('dismiss')"
  >
    <CustomSelect
      v-if="items.length > 0"
      ref="selectRef"
      :model-value="null"
      :options="selectOptions"
      :manual-mode="true"
      :auto-focus-option="false"
      :enable-keyboard-nav="true"
      :on-select="handleSelect"
      :class-names="{
        options: 'conversation-mention-menu__options',
        submenu: 'conversation-mention-menu__submenu',
        option: 'conversation-mention-menu__option',
      }"
      min-width="360px"
      options-max-height="min(420px, calc(100vh - 32px))"
      options-overflow="auto"
    />
    <div
      v-else
      class="conversation-reference-suggestion__empty"
    >
      {{ conversationMessage('conversation.input.mention.empty') }}
    </div>
  </SuggestionPopup>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type {
  SuggestionKeyDownProps,
  SuggestionProps,
} from '@tiptap/suggestion';
import { CustomSelect } from '@linnya/renderer-ui';
import type { CustomSelectOption } from '@linnya/renderer-ui';
import { FolderIcon } from '@linnya/renderer-ui/icons';
import { SuggestionPopup } from '@/shared/suggestion-popup';
import { createUserAgentAvatarIcon } from '../../user-agents';
import {
  findMentionEntryInNodes,
  type ConversationMentionEntry,
  type ConversationMentionMenuNode,
} from '../definitions/conversationReferenceSuggestion';
import { useConversationLocalization } from '../../../ui/useConversationLocalization';

interface KeyboardNavigableSelect {
  onKeyDown: typeof onKeyDown;
}

const componentProps = defineProps<{
  items: ConversationMentionMenuNode[];
  command: SuggestionProps<ConversationMentionMenuNode, ConversationMentionEntry>['command'];
  clientRect?: SuggestionProps<ConversationMentionMenuNode, ConversationMentionEntry>['clientRect'];
}>();
const emit = defineEmits<{ dismiss: [] }>();

const selectRef = ref<KeyboardNavigableSelect | null>(null);
const { conversationMessage } = useConversationLocalization();

function mapMenuNodesToSelectOptions(nodes: readonly ConversationMentionMenuNode[]): CustomSelectOption[] {
  return nodes.map((node): CustomSelectOption => {
    if (node.rowKind === 'group') {
      return { isGroup: true, label: node.label };
    }
    if (node.rowKind === 'separator') {
      return { isSeparator: true };
    }
    if (node.rowKind === 'submenu') {
      return {
        value: node.key,
        text: node.label,
        iconComponent: FolderIcon,
        iconClassName: 'conversation-mention-menu__folder',
        children: mapMenuNodesToSelectOptions(node.children),
      };
    }
    if (node.item.kind === 'agent') {
      const hasRightText = node.item.rightText.length > 0;
      return {
        value: node.item.key,
        text: node.item.agent.name,
        shortcut: hasRightText ? node.item.rightText : undefined,
        iconComponent: createUserAgentAvatarIcon(node.item.agent.icon, node.item.agent.color, 20),
        iconClassName: 'conversation-mention-menu__avatar',
        labelClassName: hasRightText ? 'conversation-mention-menu__agent-name' : undefined,
        shortcutClassName: hasRightText ? 'conversation-mention-menu__agent-desc' : undefined,
      };
    }
    return {
      value: node.item.key,
      text: node.item.reference.candidate.label,
      shortcut: node.item.reference.candidate.description,
      iconComponent: node.item.reference.candidate.icon,
    };
  });
}

const selectOptions = computed<CustomSelectOption[]>(() => mapMenuNodesToSelectOptions(componentProps.items));

function handleSelect(value: unknown): void {
  if (typeof value !== 'string') return;
  const entry = findMentionEntryInNodes(componentProps.items, value);
  if (entry) componentProps.command(entry);
}

function onKeyDown(input: SuggestionKeyDownProps): boolean {
  return selectRef.value?.onKeyDown(input) ?? false;
}

defineExpose({ onKeyDown });
</script>

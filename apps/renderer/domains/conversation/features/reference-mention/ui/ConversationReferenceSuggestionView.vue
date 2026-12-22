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
      min-width="280px"
      options-max-height="320px"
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
import { SuggestionPopup } from '@/shared/suggestion-popup';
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
        children: mapMenuNodesToSelectOptions(node.children),
      };
    }
    if (node.item.kind === 'agent') {
      return {
        value: node.item.key,
        text: node.item.agent.name,
        shortcut: node.item.rightText || undefined,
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

<template>
  <SuggestionPopup
    ref="popupRef"
    class="conversation-reference-suggestion"
    :client-rect="clientRect"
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
import { onClickOutside } from '@vueuse/core';
import type {
  SuggestionKeyDownProps,
  SuggestionProps,
} from '@tiptap/suggestion';
import { CustomSelect } from '@linnya/renderer-ui';
import type { CustomSelectOption } from '@linnya/renderer-ui';
import { SuggestionPopup } from '@/shared/suggestion-popup';
import type { ConversationReferenceSuggestionItem } from '../definitions/conversationReferenceSuggestion';
import { useConversationLocalization } from '../../../ui/useConversationLocalization';

interface KeyboardNavigableSelect {
  onKeyDown: typeof onKeyDown;
}

const componentProps = defineProps<{
  items: ConversationReferenceSuggestionItem[];
  command: SuggestionProps<ConversationReferenceSuggestionItem>['command'];
  clientRect?: SuggestionProps<ConversationReferenceSuggestionItem>['clientRect'];
}>();
const emit = defineEmits<{
  /** 点了菜单以外的地方，包括输入框里的文字。 */
  dismiss: [];
}>();

const selectRef = ref<KeyboardNavigableSelect | null>(null);
const popupRef = ref<InstanceType<typeof SuggestionPopup> | null>(null);
const { conversationMessage } = useConversationLocalization();

// 挂在外壳上而不是用 CustomSelect 的 close：没有匹配时里面没有 CustomSelect，也要能点别处关掉。
onClickOutside(popupRef, () => emit('dismiss'));

const selectOptions = computed<CustomSelectOption[]>(() => componentProps.items.map(item => ({
  value: item.key,
  text: item.candidate.label,
  shortcut: item.candidate.description,
  iconComponent: item.candidate.icon,
})));

function handleSelect(value: unknown): void {
  if (typeof value !== 'string') return;
  const item = componentProps.items.find(candidate => candidate.key === value);
  if (item) componentProps.command(item);
}

function onKeyDown(input: SuggestionKeyDownProps): boolean {
  return selectRef.value?.onKeyDown(input) ?? false;
}

defineExpose({ onKeyDown });
</script>

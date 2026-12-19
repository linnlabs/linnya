<!-- 派出过对话的行：说明下面折了几段，点开或收起。收起时带上其中最需要处理的一种状态。 -->
<template>
  <button
    type="button"
    class="chat-list-delegated"
    :class="{ 'is-expanded': group.expanded }"
    :aria-expanded="group.expanded"
    :aria-label="label"
    :title="label"
    data-testid="sidebar-delegated-toggle"
    @click.stop="emit('toggle')"
    @dblclick.stop
    @keydown.enter.stop
    @keydown.space.stop
  >
    <ConversationRunStatusIndicator v-if="group.status" :status="group.status.status" :label="group.status.label" />
    <span>{{ group.count }}</span>
    <ChevronIcon class="chat-list-delegated__chevron" direction="right" />
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import { ConversationRunStatusIndicator, type ConversationRunStatusPresentation } from '../../features/conversation-activity';
import { useConversationLocalization } from '../useConversationLocalization';

const props = defineProps<{
  readonly group: {
    readonly count: number;
    readonly expanded: boolean;
    readonly status: ConversationRunStatusPresentation | null;
  };
}>();
const emit = defineEmits<{ toggle: [] }>();

const { conversationMessage } = useConversationLocalization();
const label = computed(() => conversationMessage(
  props.group.expanded ? 'conversation.sidebar.delegated.collapse' : 'conversation.sidebar.delegated.expand',
  { count: props.group.count },
));
</script>

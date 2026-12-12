<template>
  <div
    class="workspace-conversation-surface"
    :data-workspace-conversation-presentation="presentation"
  >
    <ProjectConversationSurface
      v-if="currentScope.kind === 'project'"
      :variant="conversationVariant"
      :empty-composer-placement="emptyComposerPlacement"
      :is-active="isActive"
      :show-home-actions="presentation === 'home'"
    />
    <LinnyaAssistantChatSurface
      v-else
      :variant="conversationVariant"
      :empty-composer-placement="emptyComposerPlacement"
      :is-active="isActive"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useNavigationScope } from '@/app/navigation';
import LinnyaAssistantChatSurface from '@/domains/conversation/ui/LinnyaAssistantChatSurface.vue';
import type {
  ConversationEmptyComposerPlacement,
  ConversationSurfaceVariant,
} from '@/domains/conversation/definitions/conversationPresentation';
import ProjectConversationSurface from './ProjectConversationSurface.vue';
import type { WorkspaceConversationPresentation } from './definitions/workspaceConversationPresentation';
import {
  ensureBuiltinConversationInputContributionsInstalled,
} from '@/app/plugins/builtin/installBuiltinConversationInputContributions';

const props = withDefaults(defineProps<{
  presentation?: WorkspaceConversationPresentation;
  isActive?: boolean;
}>(), {
  presentation: 'home',
  isActive: true,
});

ensureBuiltinConversationInputContributionsInstalled();
const navigationScope = useNavigationScope();

const currentScope = computed(() => navigationScope.currentScope);
// 主区和右侧必须共享消息列与 AiAssistantInput 的完整规格；位置不能映射成视觉密度。
const conversationVariant: ConversationSurfaceVariant = 'regular';
const emptyComposerPlacement = computed<ConversationEmptyComposerPlacement>(() => (
  props.presentation === 'home' ? 'center' : 'footer'
));
</script>

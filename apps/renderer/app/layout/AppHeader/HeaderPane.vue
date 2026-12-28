<template>
  <!-- 返回入口固定在最左：整页上返回工作区；从工作台点进来时返回工作台，这时右边仍是标签栏或对话标题。 -->
  <div v-if="returnLabel" class="header-pane__return" :class="{ 'is-beside-title': documentProjectId || breadcrumbs.length > 0 }">
    <BaseButton variant="plain" size="sm" :title="returnLabel" @click="emit('return')">
      <template #icon><ChevronIcon direction="left" /></template>
      {{ returnLabel }}
    </BaseButton>
  </div>
  <DocumentTabStrip v-if="documentProjectId" :project-id="documentProjectId" />
  <div v-else-if="breadcrumbs.length > 0" class="header-pane__title" :title="breadcrumbs.join(' / ')">
    <template v-for="(segment, index) in breadcrumbs" :key="index">
      <LinkButton
        v-if="index === 0 && canReturnToParent"
        class="breadcrumb-segment breadcrumb-segment--parent-action"
        tone="muted"
        :aria-label="conversationMessage('conversation.tool.subrunDetail.back')"
        @click="emit('return-to-parent')"
      >
        {{ segment }}
      </LinkButton>
      <span v-else class="breadcrumb-segment">{{ segment }}</span>
      <span v-if="index < breadcrumbs.length - 1" class="breadcrumb-separator" aria-hidden="true">/</span>
    </template>
  </div>
  <div class="header-pane__actions">
    <!-- 中间栏让历史组保有独立间距；右侧栏将历史按钮和时间轴置于同一组。 -->
    <div v-if="isConversation && showHistory && side === 'main'" class="project-workspace-actions">
      <HeaderHistoryButtons ref="history" :history-open="historyOpen" @start="emit('new-conversation')" @history="emit('history')" />
    </div>
    <div v-if="isConversation" class="global-tool-actions">
      <HeaderHistoryButtons
        v-if="showHistory && side === 'right'"
        ref="history"
        :history-open="historyOpen"
        @start="emit('new-conversation')"
        @history="emit('history')"
      />
      <HoverTooltip :text="timelineTooltip" placement="bottom">
        <IconButton
          :label="timelineTooltip"
          :tooltip="false"
          class="project-workspace-action"
          :active="!timelineCollapsed"
          :disabled="!canToggleTimeline"
          @click="emit('toggle-timeline')"
        >
          <TimelineIcon class="project-workspace-action-icon" />
        </IconButton>
      </HoverTooltip>
    </div>
    <HeaderCommentsButton v-if="showComments" />
    <HoverTooltip
      v-if="showDocumentMenu"
      :text="layoutMessage('layout.header.moreMenu')"
      placement="bottom"
      :disabled="documentMenuOpen"
    >
      <IconButton
        ref="docMenu"
        :label="layoutMessage('layout.header.moreMenu')"
        :tooltip="false"
        class="project-workspace-action"
        @click.stop="emit('document-menu')"
      >
        <MoreIcon class="project-workspace-action-icon" direction="horizontal" />
      </IconButton>
    </HoverTooltip>
    <slot />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { BaseButton, HoverTooltip, IconButton, LinkButton, type IconButtonExposed } from '@linnya/renderer-ui';
import { ChevronIcon, MoreIcon, TimelineIcon } from '@linnya/renderer-ui/icons';
import { useConversationLocalization } from '@/domains/conversation/ui/useConversationLocalization';
import { useLayoutLocalization } from '../composables/useLayoutLocalization';
import DocumentTabStrip from './DocumentTabStrip.vue';
import HeaderCommentsButton from './HeaderCommentsButton.vue';
import HeaderHistoryButtons from './HeaderHistoryButtons.vue';

defineProps<{
  side: 'main' | 'right';
  /** 返回按钮的名称；没有可返回的去处时不传。 */
  returnLabel?: string | null;
  documentProjectId: string | null;
  showComments?: boolean;
  breadcrumbs: readonly string[];
  canReturnToParent: boolean;
  isConversation: boolean;
  showHistory: boolean;
  historyOpen: boolean;
  canToggleTimeline: boolean;
  timelineCollapsed: boolean;
  timelineTooltip: string;
  showDocumentMenu: boolean;
  documentMenuOpen: boolean;
}>();

const emit = defineEmits<{
  return: [];
  'return-to-parent': [];
  'new-conversation': [];
  history: [];
  'toggle-timeline': [];
  'document-menu': [];
}>();
const { layoutMessage } = useLayoutLocalization();
const { conversationMessage } = useConversationLocalization();
const history = ref<InstanceType<typeof HeaderHistoryButtons> | null>(null);
const docMenu = ref<IconButtonExposed | null>(null);

// 弹层仍由 HeaderRightSection 管理，只把当前按钮的定位元素交还给它。
defineExpose({
  historyElement: computed(() => history.value?.element ?? null),
  documentMenuElement: computed(() => docMenu.value?.element ?? null),
});
</script>

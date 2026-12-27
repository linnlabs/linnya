<template>
  <div
    class="workspace-sidebar-row-list sidebar-chat-list"
    :class="[
      `sidebar-chat-list--${variant}`,
      `sidebar-chat-list--${surface}`,
    ]"
  >
    <SkeletonRows
      v-if="shouldShowInitialLoading"
      class="chat-list-skeleton"
      :label="conversationMessage('conversation.sidebar.loading')"
      :rows="5"
      :size="variant === 'dropdown' ? 'sm' : 'md'"
      trailing
    />
    <div v-else-if="error" class="chat-list-state is-error">
      {{ conversationMessage('conversation.sidebar.loadFailed') }}
    </div>
    <div
      v-else-if="filteredConversations.length === 0"
      class="chat-list-state"
    >
      {{ normalizedSearchQuery
        ? conversationMessage('conversation.sidebar.empty.noMatch')
        : conversationMessage('conversation.sidebar.empty.noConversations') }}
    </div>
    <template v-else>
      <div
        v-for="conversation in visibleConversations"
        :key="conversation.conversation_id"
        class="workspace-sidebar-row chat-list-item"
        :class="{
          'is-active': isConversationActive(conversation.conversation_id),
          'is-selected': isConversationBatchSelected(conversation.conversation_id),
          'is-pinned': conversation.is_pinned === true,
          'is-deleting': isConversationDeleting(conversation.conversation_id),
          'is-cleanup-pending': conversation.cleanup_pending === true,
          'is-renaming': editingConversationId === conversation.conversation_id,
          'is-history-reveal-pulse': isHistoryRevealPulseActive,
          'is-awaiting-user': runTrailingTextOf(conversation.conversation_id) !== null,
          'is-scheduled': conversation.scheduled_task !== undefined,
          'is-delegated': isDelegatedRow(conversation.conversation_id),
        }"
        :title="conversation.scheduled_task
          ? conversationMessage('conversation.sidebar.scheduledTask.tooltip', { count: conversation.scheduled_task.run_count })
          : undefined"
        role="button"
        :tabindex="isConversationUnavailable(conversation) ? -1 : 0"
        :aria-disabled="isConversationUnavailable(conversation) ? 'true' : undefined"
        @click="handleClickConversation($event, conversation)"
        @contextmenu.prevent="handleContextMenu($event, conversation)"
        @keydown.enter.prevent="handleSelectConversation(conversation)"
        @keydown.space.prevent="handleSelectConversation(conversation)"
      >
        <span class="workspace-sidebar-row-icon chat-list-status-slot">
          <ConversationRunStatusIndicator
            v-if="runStatusOf(conversation.conversation_id)"
            :status="runStatusOf(conversation.conversation_id)!.status"
            :label="runStatusOf(conversation.conversation_id)!.label"
          />
          <ClockIcon
            v-else-if="conversation.scheduled_task"
            class="chat-list-status-icon"
          />
          <PinIcon
            v-else-if="conversation.is_pinned === true"
            class="chat-list-status-icon"
          />
        </span>
        <InlineTextInput
          v-if="editingConversationId === conversation.conversation_id"
          v-model="editingTitle"
          @commit="confirmRename(conversation)"
          @cancel="cancelRename"
        />
        <span v-else class="workspace-sidebar-row-label chat-list-title">
          {{ conversation.scheduled_task?.task_name
            || conversation.title
            || conversationMessage('conversation.sidebar.untitled') }}
        </span>
        <SidebarDelegatedToggle
          v-if="editingConversationId !== conversation.conversation_id && delegatedGroupOf(conversation.conversation_id)"
          :group="delegatedGroupOf(conversation.conversation_id)!"
          @toggle="toggleDelegated(conversation.conversation_id)"
        />
        <span
          v-if="editingConversationId !== conversation.conversation_id && scheduledUnreadOf(conversation) > 0"
          class="chat-list-badge"
          :aria-label="conversationMessage('conversation.sidebar.scheduledTask.unread', { count: scheduledUnreadOf(conversation) })"
        >{{ scheduledUnreadOf(conversation) }}</span>
        <span
          v-else-if="editingConversationId !== conversation.conversation_id"
          class="chat-list-time"
          :class="{ 'is-run-flag': runTrailingTextOf(conversation.conversation_id) !== null }"
        >
          {{ isConversationDeleting(conversation.conversation_id)
            ? conversationMessage('conversation.sidebar.deleting')
            : conversation.cleanup_pending === true
              ? conversationMessage('conversation.sidebar.cleanupPending')
              : runTrailingTextOf(conversation.conversation_id) ?? formatListTime(conversation.last_event_at) }}
        </span>
        <span
          v-if="editingConversationId !== conversation.conversation_id"
          class="workspace-sidebar-row-actions chat-list-actions"
          @click.stop
        >
          <IconButton
            :label="conversationMessage('conversation.sidebar.moreOptions')"
            class="chat-list-action-button"
            :ref="(element) => setMenuButtonRef(conversation.conversation_id, element)"
            :disabled="isConversationDeleting(conversation.conversation_id)"
            @click.stop="toggleMoreMenu(conversation)"
          >
            <MoreIcon direction="horizontal" />
          </IconButton>
        </span>
      </div>

      <button
        v-if="shouldShowExpandControl"
        class="chat-list-toggle-row"
        type="button"
        @click="expandConversationList"
      >
        {{ conversationMessage('conversation.sidebar.expand') }}
      </button>

      <button
        v-else-if="shouldShowCollapseControl"
        class="chat-list-toggle-row"
        type="button"
        @click="collapseConversationList"
      >
        {{ conversationMessage('conversation.sidebar.collapse') }}
      </button>
    </template>

    <!-- 两个菜单都由在场状态撑住：退场期间仍按原对话渲染选项，退场播完才卸掉 Teleport。
         外层只补共享退场，入场由菜单表面自己播，原点按实际落点取角。 -->
    <Teleport v-if="moreMenuPresence.retained.value" to="body">
      <DropdownTransition leave-only @after-leave="moreMenuPresence.onAfterLeave">
        <div
          v-if="moreMenuPresence.visible.value"
          ref="menuDropdownRef"
          class="sidebar-chat-menu-wrapper"
          :style="menuDropdownStyle"
        >
          <CustomSelect
            :model-value="null"
            :options="activeMenuOptions"
            :manual-mode="true"
            variant="minimal"
            :bordered="false"
            :external-trigger-ref="activeMenuButtonRef"
            @update:model-value="handleMenuSelect"
            @close="closeMoreMenu"
          />
        </div>
      </DropdownTransition>
    </Teleport>

    <Teleport v-if="contextMenuPresence.retained.value" to="body">
      <DropdownTransition leave-only @after-leave="contextMenuPresence.onAfterLeave">
        <div
          v-if="contextMenuPresence.visible.value"
          ref="contextMenuDropdownRef"
          class="sidebar-chat-menu-wrapper"
          :style="contextMenuDropdownStyle"
        >
          <CustomSelect
            :model-value="null"
            :options="contextMenuOptions"
            :manual-mode="true"
            variant="minimal"
            :bordered="false"
            @update:model-value="handleContextMenuSelect"
            @close="closeContextMenu"
          />
        </div>
      </DropdownTransition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { useSidebarChatList } from './sidebarChatList/useSidebarChatList';
import type { SidebarChatListEmit, SidebarChatListProps } from './sidebarChatList/definitions';
import { ClockIcon, PinIcon } from '@linnya/renderer-ui/icons';
import { MoreIcon } from '@linnya/renderer-ui/icons';
import { CustomSelect, DropdownTransition, IconButton, InlineTextInput, SkeletonRows } from '@linnya/renderer-ui';
import { ConversationRunStatusIndicator } from '../features/conversation-activity';
import SidebarDelegatedToggle from './sidebarChatList/SidebarDelegatedToggle.vue';

const props = defineProps<SidebarChatListProps>();
const emit = defineEmits<SidebarChatListEmit>();

const {
  variant,
  surface,
  conversationMessage,
  shouldShowInitialLoading,
  error,
  filteredConversations,
  normalizedSearchQuery,
  visibleConversations,
  delegatedGroupOf,
  toggleDelegated,
  isDelegatedRow,
  isConversationActive,
  isConversationBatchSelected,
  isConversationDeleting,
  isConversationUnavailable,
  isHistoryRevealPulseActive,
  editingConversationId,
  editingTitle,
  setMenuButtonRef,
  confirmRename,
  cancelRename,
  formatListTime,
  toggleMoreMenu,
  shouldShowExpandControl,
  expandConversationList,
  shouldShowCollapseControl,
  collapseConversationList,
  moreMenuPresence,
  menuDropdownRef,
  menuDropdownStyle,
  activeMenuOptions,
  activeMenuButtonRef,
  handleMenuSelect,
  closeMoreMenu,
  closeContextMenu,
  contextMenuPresence,
  contextMenuDropdownRef,
  contextMenuDropdownStyle,
  contextMenuOptions,
  handleContextMenu,
  handleContextMenuSelect,
  handleClickConversation,
  handleSelectConversation,
  runStatusOf,
  runTrailingTextOf,
} = useSidebarChatList(props, emit);

/** 定时任务折叠行的未读数；删除中、清理中或有运行状态提示（如等你批准）时让位给那段文字。 */
function scheduledUnreadOf(conversation: { conversation_id: string; scheduled_task?: { unread_count: number }; cleanup_pending?: boolean }): number {
  if (!conversation.scheduled_task) return 0;
  if (isConversationDeleting(conversation.conversation_id) || conversation.cleanup_pending === true) return 0;
  if (runTrailingTextOf(conversation.conversation_id) !== null) return 0;
  return conversation.scheduled_task.unread_count;
}
</script>

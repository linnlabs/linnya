<!-- 项目收件箱左侧列表栏：加载骨架、失败重试、状态空态、可选择来件行与分页加载更多。 -->
<template>
  <div class="project-inbox-list">
    <div
      v-if="loadState === 'loading' && items.length === 0"
      class="project-inbox-list__skeleton"
    >
      <SkeletonRows
        :rows="6"
        :label="inboxMessage('inbox.list.loading')"
      />
    </div>

    <div
      v-else-if="loadState === 'error' && items.length === 0"
      class="project-inbox-list__state"
      role="alert"
      data-testid="inbox-list-error"
    >
      <ErrorCircleIcon class="project-inbox-list__state-icon is-error" />
      <p class="project-inbox-list__state-title">{{ loadError || inboxMessage('inbox.list.loadFailed') }}</p>
      <BaseButton
        variant="secondary"
        size="sm"
        data-testid="inbox-retry"
        @click="emit('retry')"
      >
        {{ inboxMessage('inbox.list.retry') }}
      </BaseButton>
    </div>

    <div
      v-else-if="loadState === 'ready' && items.length === 0"
      class="project-inbox-list__state"
      data-testid="inbox-list-empty"
    >
      <ArchiveCheckmarkIcon class="project-inbox-list__state-icon" />
      <p class="project-inbox-list__state-title">{{ emptyCopy.title }}</p>
      <p class="project-inbox-list__state-hint">{{ emptyCopy.hint }}</p>
    </div>

    <template v-else>
      <div
        class="project-inbox-list__items"
        role="listbox"
        :aria-label="inboxMessage('inbox.list.ariaLabel')"
      >
        <button
          v-for="item in items"
          :key="item.id"
          type="button"
          role="option"
          class="project-inbox-row"
          :class="{
            'is-selected': item.id === selectedItemId,
            'is-unread': item.read_at === null,
            'is-handled': item.handled_at !== null,
          }"
          :aria-selected="item.id === selectedItemId"
          :data-item-id="item.id"
          data-testid="inbox-list-row"
          @click="emit('select', item)"
        >
          <span class="project-inbox-row__top">
            <span class="project-inbox-row__title" :title="item.title">{{ item.title }}</span>
            <span class="project-inbox-row__time">{{ historyTime(item.occurred_at) }}</span>
          </span>
          <span class="project-inbox-row__bottom">
            <span class="project-inbox-row__source">{{ rowOriginText(item) }}</span>
            <span
              v-if="item.delivery !== 'none'"
              class="project-inbox-pill"
              :class="`is-${deliveryPresentation(item.delivery).tone}`"
            >
              {{ deliveryPresentation(item.delivery).text }}
            </span>
          </span>
        </button>
      </div>

      <p
        v-if="loadMoreError"
        class="project-inbox-list__more-error"
        role="alert"
        data-testid="inbox-load-more-error"
      >
        {{ loadMoreError }}
      </p>

      <div v-if="hasMore" class="project-inbox-list__footer">
        <LinkButton
          tone="muted"
          underline="hover"
          :disabled="loadingMore"
          data-testid="inbox-load-more"
          @click="emit('load-more')"
        >
          {{ inboxMessage(loadingMore ? 'inbox.list.loadingMore' : 'inbox.list.loadMore') }}
        </LinkButton>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useHistoryTime } from '@app/localization';
import type { InboxItem } from '@app/schemas/inbox';
import { BaseButton, LinkButton, SkeletonRows } from '@linnya/renderer-ui';
import { ArchiveCheckmarkIcon, ErrorCircleIcon } from '@linnya/renderer-ui/icons';
import type { InboxStatusFilter } from '../definitions/inbox';
import { presentInboxDelivery } from '../functions/inboxPresentation';
import { useInboxLocalization } from './useInboxLocalization';

const props = defineProps<{
  readonly items: readonly InboxItem[];
  readonly selectedItemId: string | null;
  readonly statusFilter: InboxStatusFilter;
  readonly loadState: 'idle' | 'loading' | 'ready' | 'error';
  readonly loadError: string;
  readonly loadMoreError: string;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
}>();

const emit = defineEmits<{
  select: [item: InboxItem];
  retry: [];
  'load-more': [];
}>();

const { inboxMessage } = useInboxLocalization();
const { historyTime } = useHistoryTime();

const emptyCopy = computed(() => {
  switch (props.statusFilter) {
    case 'pending':
      return {
        title: inboxMessage('inbox.list.emptyPendingTitle'),
        hint: inboxMessage('inbox.list.emptyPendingHint'),
      };
    case 'handled':
      return {
        title: inboxMessage('inbox.list.emptyHandledTitle'),
        hint: inboxMessage('inbox.list.emptyHandledHint'),
      };
    default:
      return {
        title: inboxMessage('inbox.list.emptyAllTitle'),
        hint: inboxMessage('inbox.list.emptyAllHint'),
      };
  }
});

function rowOriginText(item: InboxItem): string {
  return [item.sender, item.source].filter(Boolean).join(' · ') || item.account;
}

function deliveryPresentation(delivery: InboxItem['delivery']) {
  return presentInboxDelivery(delivery, inboxMessage);
}
</script>

<template>
  <section class="inbox-overview" :aria-label="t('inbox.title')" data-testid="inbox-overview">
    <div class="inbox-overview__tools">
      <SegmentedTabs :model-value="status" :tabs="tabs" :aria-label="t('inbox.tabs.label')" @update:model-value="selectStatus" />
      <CustomSelect
        class="inbox-overview__project"
        :model-value="project ?? allProjects"
        :options="options"
        :trigger-aria-label="t('inbox.overview.project')"
        :search-placeholder="t('inbox.overview.project')"
        min-width="180px"
        searchable
        show-selected-checkmark
        use-portal-to-body
        option-label-overflow="ellipsis"
        @update:model-value="value => project = value === allProjects ? null : value"
      />
    </div>
    <div v-if="failed" class="inbox-overview__state" role="alert">
      {{ t('inbox.list.loadFailed') }}
      <BaseButton variant="secondary" size="sm" @click="load()">{{ t('inbox.list.retry') }}</BaseButton>
    </div>
    <div v-if="actionError" class="inbox-overview__state" role="alert">{{ actionError }}</div>
    <SkeletonRows v-if="loading && !items.length" :rows="5" :label="t('inbox.list.loading')" />
    <div v-else-if="!failed && !items.length" class="inbox-overview__state" role="status">
      <ArchiveCheckmarkIcon />
      <strong>{{ emptyTitle }}</strong>
      <span v-if="status !== 'handled'">{{ t('inbox.overview.empty') }}</span>
      <BaseButton v-if="project" variant="plain" size="sm" @click="project = null">{{ t('inbox.overview.allProjects') }}</BaseButton>
    </div>
    <div v-else class="inbox-overview__list" :aria-busy="loading">
      <div v-for="item in items" :key="item.id" class="inbox-overview__row" :data-item-id="item.id">
        <button type="button" class="inbox-overview__open" @click="open(item)">
          <span class="inbox-overview__heading">
            <span v-if="item.read_at === null" class="inbox-overview__dot" role="img" :aria-label="t('inbox.list.unreadBadge')" />
            <span class="inbox-overview__title" :title="item.title">{{ item.title }}</span>
            <span class="inbox-overview__time">{{ historyTime(item.received_at) }}</span>
          </span>
          <span class="inbox-overview__meta">
            <span class="inbox-overview__name" :title="names.get(item.project_id)">{{ names.get(item.project_id) }}</span>
            <span v-if="item.direction === 'outgoing'">{{ t('inbox.direction.outgoing') }}</span>
            <span class="inbox-overview__source">{{ item.sender ? item.sender + ' · ' : '' }}{{ item.source }}</span>
          </span>
          <span v-if="item.summary" class="inbox-overview__summary">{{ item.summary }}</span>
        </button>
        <BaseButton variant="plain" size="sm" :disabled="saving.has(item.id)" @click="toggle(item)">
          {{ t(item.handled_at === null ? 'inbox.action.handle' : 'inbox.action.reopen') }}
        </BaseButton>
      </div>
      <div v-if="next && !failed" class="inbox-overview__more">
        <BaseButton variant="plain" size="sm" :disabled="loading" @click="load(true)">
          {{ t(loading ? 'inbox.list.loadingMore' : 'inbox.list.loadMore') }}
        </BaseButton>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, toRef } from 'vue';
import { useHistoryTime } from '@app/localization';
import { BaseButton, CustomSelect, SegmentedTabs, SkeletonRows } from '@linnya/renderer-ui';
import { ArchiveCheckmarkIcon } from '@linnya/renderer-ui/icons';
import type { InboxOverviewProject } from '../definitions/inbox';
import { useInboxOverview } from '../orchestration/useInboxOverview';
import { useInboxLocalization } from './useInboxLocalization';
import '../styles/inboxOverview.css';

const props = defineProps<{ projects: readonly InboxOverviewProject[] }>();
const { inboxMessage: t } = useInboxLocalization();
const { historyTime } = useHistoryTime();
const { status, project, names, items, next, loading, failed, actionError, saving, load, open, toggle } =
  useInboxOverview(toRef(props, 'projects'), t);
const allProjects = '__all_projects__';
const options = computed(() => [
  { value: allProjects, text: t('inbox.overview.allProjects') },
  ...props.projects.map(item => ({ value: item.project_id, text: item.name })).sort((a, b) => a.text.localeCompare(b.text)),
]);
const filters = ['pending', 'handled', 'all'] as const;
const tabs = computed(() => filters.map(id => ({ id, label: t(`inbox.tabs.${id}`) })));
const emptyTitle = computed(() => ({
  pending: t('inbox.list.emptyPendingTitle'),
  handled: t('inbox.list.emptyHandledTitle'),
  all: t('inbox.list.emptyAllTitle'),
})[status.value]);

function selectStatus(value: string): void {
  const filter = filters.find(id => id === value);
  if (filter) status.value = filter;
}
</script>

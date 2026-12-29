<template>
  <OverviewHandledPage v-if="view.handledScroll !== null" :summary="summary" @open="target => emit('open', target)" />
  <div v-else class="workbench-needs">
    <div v-if="showToolbar" class="workbench-needs__filters" data-testid="workbench-needs-filters">
      <CustomSelect
        class="workbench-needs__filter-select workbench-needs__filter-select--project"
        :model-value="view.needsProjectId ?? ALL_PROJECTS_FILTER_VALUE"
        :options="projectOptions"
        :trigger-aria-label="workbenchMessage('workbench.needs.filter.project')"
        :search-placeholder="workbenchMessage('workbench.needs.filter.projectSearch')"
        min-width="180px"
        searchable
        show-selected-checkmark
        use-portal-to-body
        option-label-overflow="ellipsis"
        data-testid="workbench-filter-project"
        @update:model-value="handleProjectFilter"
      />
      <CustomSelect
        class="workbench-needs__filter-select"
        :model-value="view.needsType"
        :options="typeOptions"
        :trigger-aria-label="workbenchMessage('workbench.needs.filter.type')"
        min-width="136px"
        show-selected-checkmark
        use-portal-to-body
        data-testid="workbench-filter-type"
        @update:model-value="handleTypeFilter"
      />
      <CustomSelect
        v-if="view.needsType === 'incoming'"
        class="workbench-needs__filter-select"
        :model-value="view.incomingStatus"
        :options="statusOptions"
        :trigger-aria-label="workbenchMessage('workbench.needs.filter.status')"
        min-width="120px"
        show-selected-checkmark
        use-portal-to-body
        data-testid="workbench-filter-status"
        @update:model-value="handleStatusFilter"
      />
      <span
        v-if="filteredCountText"
        class="workbench-needs__filter-count"
        role="status"
        data-testid="workbench-filter-count"
      >
        {{ filteredCountText }}
      </span>
      <BaseButton
        v-if="isFiltered"
        variant="plain"
        size="sm"
        data-testid="workbench-filter-clear"
        @click="clearFilters"
      >
        {{ workbenchMessage('workbench.needs.filter.clear') }}
      </BaseButton>
    </div>

    <div
      v-if="incomingFailed"
      class="workbench-view__partial"
      role="status"
      data-testid="workbench-incoming-failed"
    >
      <span>{{ workbenchMessage('workbench.needs.incoming.failed') }}</span>
      <BaseButton variant="plain" size="sm" data-testid="workbench-incoming-retry" @click="incomingFeed?.retry()">
        {{ workbenchMessage('workbench.retry') }}
      </BaseButton>
    </div>

    <BaseButton
      v-if="updateCount"
      variant="plain"
      size="sm"
      data-testid="workbench-apply-updates"
      @click="showUpdates"
    >
      {{ workbenchMessage('workbench.needs.updates', { count: updateCount }) }}
    </BaseButton>
    <OverviewSplit :selected="active?.key ?? null" @at-top="setAtTop">
      <OverviewTaskPluginNote
        v-if="view.needsType !== 'incoming'"
        :tasks="inactiveTasks"
        message="workbench.needs.tasksOff"
        @open="target => emit('open', target)"
      />

      <SkeletonRows
        v-if="incomingLoading && !items.length"
        class="workbench-needs__skeleton"
        :rows="4"
        :label="workbenchMessage('workbench.section.needs')"
      />

      <div
        v-else-if="!items.length"
        class="workbench-empty"
        :data-testid="emptyTestId"
      >
        <p class="workbench-empty__text">{{ emptyText }}</p>
        <BaseButton
          v-if="isFiltered && !uncertain && !incomingFailed"
          variant="plain"
          size="sm"
          data-testid="workbench-empty-clear-filters"
          @click="clearFilters"
        >
          {{ workbenchMessage('workbench.needs.filter.clear') }}
        </BaseButton>
      </div>

      <template v-for="group in groups" :key="group.key">
        <h2 v-if="group.title" class="workbench-group-title" :data-need-group="group.key">
          <MiddleTruncateText :text="group.title" :data-linnya-tooltip="group.title" data-linnya-tooltip-truncated-only />
          <span class="workbench-group-title__count">{{ group.items.length }}</span>
        </h2>
        <OverviewNeedRow
          v-for="item in group.items"
          :key="item.key"
          :item="item"
          :display="display"
          :compact="!!active"
          :selected="active?.key === item.key"
          @select="openQueueItem(item)"
        />
        <div v-if="group.hasMoreInGroup && !incomingFailed" class="workbench-needs__load-more">
          <BaseButton
            variant="plain"
            size="sm"
            :disabled="Boolean(incomingFeed?.loadingMore)"
            data-overview-load-more="group"
            data-testid="workbench-incoming-load-more-group"
            @click="incomingFeed?.loadMore()"
          >
            {{ workbenchMessage(incomingFeed?.loadingMore ? 'workbench.needs.incoming.loadingMore' : 'workbench.needs.incoming.loadMoreGroup') }}
          </BaseButton>
        </div>
      </template>

      <div v-if="showTailLoadMore" class="workbench-needs__load-more">
        <BaseButton
          variant="plain"
          size="sm"
          :disabled="Boolean(incomingFeed?.loadingMore)"
          data-overview-load-more="tail"
          data-testid="workbench-incoming-load-more"
          @click="incomingFeed?.loadMore()"
        >
          {{ workbenchMessage(incomingFeed?.loadingMore ? 'workbench.needs.incoming.loadingMore' : 'workbench.needs.incoming.loadMore') }}
        </BaseButton>
      </div>

      <div v-if="!active" class="workbench-needs__footer">
        <button ref="handled" type="button" class="workbench-quiet-link" data-testid="workbench-handled-open" @click="view.openHandled()">
          {{ workbenchMessage('workbench.handled.open') }}<ChevronIcon direction="right" />
        </button>
        <button
          v-if="incomingFeed?.openSettings"
          type="button"
          class="workbench-quiet-link"
          data-testid="workbench-incoming-settings"
          @click="incomingFeed.openSettings(view.needsProjectId)"
        >
          {{ workbenchMessage('workbench.needs.incoming.settings') }}
        </button>
      </div>

      <template #panel>
        <OverviewNeedPanel
          v-if="active?.kind === 'need'"
          :key="active.key"
          :item="active.item"
          :index="active.index"
          :total="items.length"
          :complete="refreshWorkbench"
          @prev="step(-1)"
          @next="step(1)"
          @next-available="advance"
          @close="view.closePanel"
          @open="target => emit('open', target)"
        >
          <template v-if="$slots.decision" #decision="slotProps"><slot name="decision" v-bind="slotProps" /></template>
          <template v-if="$slots.question" #question="slotProps"><slot name="question" v-bind="slotProps" /></template>
          <template v-if="$slots.approval" #approval="slotProps"><slot name="approval" v-bind="slotProps" /></template>
          <template v-if="$slots.preview" #preview="slotProps"><slot name="preview" v-bind="slotProps" /></template>
        </OverviewNeedPanel>

        <OverviewIncomingPanel
          v-else-if="active?.kind === 'incoming'"
          :key="active.key"
          :panel-key="active.key"
          :project-id="active.projectId"
          :item-id="active.itemId"
          :project-name="activeIncomingProjectName"
          :project-visible="activeIncomingProjectVisible"
          :temporary-jump="active.temporaryJump"
          :index="active.index"
          :total="items.length"
          @prev="step(-1)"
          @next="step(1)"
          @next-available="advance"
          @close="view.closePanel"
        >
          <template v-if="$slots.incomingDetail" #incomingDetail="slotProps">
            <slot name="incomingDetail" v-bind="slotProps" />
          </template>
        </OverviewIncomingPanel>
      </template>
    </OverviewSplit>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from 'vue';
import type { WorkbenchSummary } from '@app/schemas/workbench';
import { BaseButton, CustomSelect, MiddleTruncateText, SkeletonRows, type CustomSelectOption } from '@linnya/renderer-ui';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import {
  OVERVIEW_NEED_GROUPS,
  type OverviewIncomingFeed,
  type OverviewIncomingStatus,
  type OverviewNeedTypeFilter,
} from '../definitions/overviewProjection';
import type { OverviewNeedSlots } from '../definitions/overviewSlots';
import type { WorkbenchTarget } from '../definitions/workbenchPresentation';
import {
  ALL_PROJECTS_FILTER_VALUE,
  buildProjectFilterOptions,
} from '../functions/overviewProjection';
import { findInactiveTasks } from '../functions/taskAvailability';
import { refreshWorkbench } from '../orchestration/refreshWorkbench';
import { useOverviewNeeds } from '../orchestration/useOverviewNeeds';
import { useWorkbenchStore } from '../store/workbenchStore';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';
import OverviewHandledPage from './OverviewHandledPage.vue';
import OverviewIncomingPanel from './OverviewIncomingPanel.vue';
import OverviewNeedPanel from './OverviewNeedPanel.vue';
import OverviewNeedRow from './OverviewNeedRow.vue';
import OverviewSplit from './OverviewSplit.vue';
import OverviewTaskPluginNote from './OverviewTaskPluginNote.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import { useWorkbenchPresentation } from './useWorkbenchPresentation';

const props = defineProps<{
  summary: WorkbenchSummary;
  incomingFeed?: OverviewIncomingFeed;
}>();
const emit = defineEmits<{ open: [target: WorkbenchTarget] }>();
defineSlots<OverviewNeedSlots>();

const { currentLocale, workbenchMessage } = useWorkbenchLocalization();
const view = useWorkbenchViewStore();
const store = useWorkbenchStore();
const uncertain = computed(() => store.isNeedsCountPartial);
const inactiveTasks = computed(() => findInactiveTasks(props.summary.projects));
const handled = useTemplateRef('handled');

// 从已处理返回后，焦点回到刚才点的入口。
watch(() => view.handledScroll, async position => {
  if (position !== null) return;
  await nextTick();
  handled.value?.focus();
});

// 被筛选的项目删除后自动回到「全部项目」，避免滞留在空筛选态。
watch(
  () => props.summary.projects.map(project => project.project_id),
  projectIds => {
    if (view.needsProjectId !== null && !projectIds.includes(view.needsProjectId)) {
      view.setNeedsFilters({ projectId: null });
    }
  },
);

const { active, groups, items, display, updateCount, showUpdates, setAtTop, hasMoreIncoming, openQueueItem, step, advance } = useOverviewNeeds(
  () => props.summary,
  () => props.incomingFeed,
  useWorkbenchPresentation(),
  workbenchMessage,
);

const projectOptions = computed(() => buildProjectFilterOptions(
  props.summary.projects,
  currentLocale.value,
  workbenchMessage('workbench.needs.filter.allProjects'),
));

const typeOptions = computed<readonly CustomSelectOption<OverviewNeedTypeFilter>[]>(() => [
  { value: 'all', text: workbenchMessage('workbench.needs.filter.allTypes') },
  ...OVERVIEW_NEED_GROUPS.map(group => ({
    value: group,
    text: workbenchMessage(`workbench.needs.group.${group}`),
  })),
]);

const statusOptions = computed<readonly CustomSelectOption<OverviewIncomingStatus>[]>(() => [
  { value: 'pending', text: workbenchMessage('workbench.needs.filter.statusPending') },
  { value: 'handled', text: workbenchMessage('workbench.needs.filter.statusHandled') },
  { value: 'all', text: workbenchMessage('workbench.needs.filter.statusAll') },
]);

const showToolbar = computed(() => props.summary.projects.length > 0 || Boolean(props.incomingFeed?.available));

const isFiltered = computed(() => (
  view.needsProjectId !== null
  || view.needsType !== 'all'
  || view.incomingStatus !== 'pending'
));

const includesIncoming = computed(() => view.needsType === 'all' || view.needsType === 'incoming');
const incomingFailed = computed(() => Boolean(includesIncoming.value && props.incomingFeed?.failed));
const incomingLoading = computed(() => Boolean(includesIncoming.value && props.incomingFeed?.loading));

/** 仅当筛选结果范围完整（无未加载分页、无来源缺失或加载中）时才显示精确件数。 */
const filteredCountText = computed(() => {
  if (!isFiltered.value) return null;
  if (uncertain.value || incomingFailed.value || incomingLoading.value || hasMoreIncoming.value) {
    return null;
  }
  return workbenchMessage('workbench.needs.filter.count', { count: items.value.length });
});

const showTailLoadMore = computed(() => (
  hasMoreIncoming.value
  && !incomingFailed.value
  && !groups.value.some(group => group.hasMoreInGroup)
));

const emptyTestId = computed(() => {
  if (uncertain.value || incomingFailed.value) return 'workbench-needs-unread';
  if (isFiltered.value) return 'workbench-needs-filtered-empty';
  return 'workbench-needs-empty';
});

const emptyText = computed(() => {
  if (uncertain.value || incomingFailed.value) return workbenchMessage('workbench.needs.unread');
  if (isFiltered.value) return workbenchMessage('workbench.needs.filter.empty');
  return workbenchMessage(inactiveTasks.value ? 'workbench.needs.noneOther' : 'workbench.needs.none');
});

const activeIncomingProject = computed(() => {
  const current = active.value;
  if (current?.kind !== 'incoming') return null;
  return props.summary.projects.find(project => project.project_id === current.projectId) ?? null;
});
const activeIncomingProjectVisible = computed(() => activeIncomingProject.value !== null);
const activeIncomingProjectName = computed(() => activeIncomingProject.value?.name ?? null);

function handleProjectFilter(value: string | null): void {
  view.setNeedsFilters({
    projectId: !value || value === ALL_PROJECTS_FILTER_VALUE ? null : value,
  });
}

function handleTypeFilter(value: string | null): void {
  if (!value) return;
  const candidate = value === 'all'
    ? 'all'
    : OVERVIEW_NEED_GROUPS.find(group => group === value);
  if (candidate) view.setNeedsFilters({ type: candidate });
}

function handleStatusFilter(value: string | null): void {
  if (value === 'pending' || value === 'handled' || value === 'all') {
    view.setNeedsFilters({ status: value });
  }
}

function clearFilters(): void {
  view.resetNeedsFilters();
}
</script>

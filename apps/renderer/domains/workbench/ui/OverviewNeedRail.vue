<template>
  <aside class="workbench-aside" aria-labelledby="workbench-needs-heading">
    <div class="workbench-aside__head">
      <h2 id="workbench-needs-heading" class="workbench-section__heading">
        <span>{{ workbenchMessage('workbench.section.needs') }}</span>
        <span v-if="needs.length > 0" class="workbench-heading-count">{{ needs.length }}</span>
      </h2>
    </div>

    <p
      v-if="needs.length === 0 && needsUncertain"
      class="workbench-aside__empty"
      data-testid="workbench-needs-unread"
    >
      {{ workbenchMessage('workbench.needs.unread') }}
    </p>
    <p
      v-else-if="needs.length === 0"
      class="workbench-aside__empty"
      data-testid="workbench-needs-empty"
    >
      {{ workbenchMessage('workbench.needs.none') }}
    </p>

    <div v-else class="workbench-groups">
      <section
        v-for="group in groups"
        :key="group.key"
        class="workbench-group"
        :data-need-group="group.key"
      >
        <h3 class="workbench-group__title">
          <span v-if="group.warningDot" class="workbench-group__dot" aria-hidden="true" />
          <span>{{ group.title }}</span>
          <span class="workbench-group__count">{{ group.items.length }}</span>
        </h3>

        <ul class="workbench-need-list">
          <li v-for="item in visibleGroupItems(group)" :key="item.key">
            <OverviewNeedRow
              :item="item"
              :selected="selectedKey === item.key"
              @select="emit('select', item.key)"
            />
          </li>
        </ul>

        <button
          v-if="group.defaultVisibleCount !== null && group.items.length > group.defaultVisibleCount"
          type="button"
          class="workbench-more"
          data-testid="workbench-review-expand"
          @click="view.setReviewGroupExpanded(!view.reviewGroupExpanded)"
        >
          {{ view.reviewGroupExpanded
            ? workbenchMessage('workbench.needs.less')
            : workbenchMessage('workbench.needs.more', { count: group.items.length - group.defaultVisibleCount }) }}
        </button>
      </section>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue';
import {
  groupOverviewNeeds,
  type OverviewNeedGroup,
  type OverviewNeedItem,
} from '../functions/overviewProjection';
import { areNeedsUncertain } from '../functions/workbenchProjects';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';
import OverviewNeedRow from './OverviewNeedRow.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import { useWorkbenchStale } from './useWorkbenchStale';
import { useWorkbenchUnavailable } from './useWorkbenchUnavailable';

const props = defineProps<{
  readonly needs: readonly OverviewNeedItem[];
  readonly selectedKey: string | null;
}>();

const emit = defineEmits<{
  select: [key: string];
}>();

const { workbenchMessage } = useWorkbenchLocalization();
const unavailable = useWorkbenchUnavailable();
const stale = useWorkbenchStale();
const view = useWorkbenchViewStore();

const needsUncertain = computed(() => areNeedsUncertain(unavailable.value, stale.value));
const groups = computed(() => groupOverviewNeeds(props.needs, workbenchMessage));

function visibleGroupItems(group: OverviewNeedGroup): readonly OverviewNeedItem[] {
  if (group.defaultVisibleCount === null || view.reviewGroupExpanded) {
    return group.items;
  }
  return group.items.slice(0, group.defaultVisibleCount);
}

watch(() => props.selectedKey, key => {
  if (!key || view.reviewGroupExpanded) return;
  const reviewGroup = groups.value.find(group => group.key === 'review');
  if (!reviewGroup || reviewGroup.defaultVisibleCount === null) return;
  const index = reviewGroup.items.findIndex(item => item.key === key);
  if (index >= reviewGroup.defaultVisibleCount) {
    view.setReviewGroupExpanded(true);
  }
});
</script>

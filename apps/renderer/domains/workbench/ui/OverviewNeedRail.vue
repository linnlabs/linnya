<template>
  <aside
    ref="rail"
    class="workbench-aside"
    data-linnya-scrollbar="hidden"
    aria-labelledby="workbench-needs-heading">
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
        v-for="{ group, slice } in groupEntries"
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
          <li v-for="item in slice.visible" :key="item.key">
            <OverviewNeedRow
              :item="item"
              :selected="selectedKey === item.key"
              @select="emit('select', item.key)"
            />
          </li>
        </ul>

        <button
          v-if="slice.canToggle"
          type="button"
          class="workbench-more"
          data-testid="workbench-review-expand"
          @click="view.setReviewGroupExpanded(!view.reviewGroupExpanded)"
        >
          {{ slice.hiddenCount === 0
            ? workbenchMessage('workbench.needs.less')
            : workbenchMessage('workbench.needs.more', { count: slice.hiddenCount }) }}
        </button>
      </section>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue';
import {
  groupOverviewNeeds,
  sliceNeedGroupItems,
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
const rail = useTemplateRef<HTMLElement>('rail');

const needsUncertain = computed(() => areNeedsUncertain(unavailable.value, stale.value));
const groups = computed(() => groupOverviewNeeds(props.needs, workbenchMessage));
const groupEntries = computed(() => groups.value.map(group => ({
  group,
  slice: sliceNeedGroupItems(group, view.reviewGroupExpanded),
})));

watch(() => props.selectedKey, key => {
  if (!key || view.reviewGroupExpanded) return;
  const entry = groupEntries.value.find(candidate => candidate.group.key === 'review');
  if (!entry || entry.slice.hiddenCount === 0 || entry.group.defaultVisibleCount === null) return;
  const index = entry.group.items.findIndex(item => item.key === key);
  if (index >= entry.group.defaultVisibleCount) {
    view.setReviewGroupExpanded(true);
  }
});

// 用“上一件 / 下一件”或方向键切换时，选中的那一行可能在右栏的滚动范围之外。
watch(() => props.selectedKey, key => {
  if (key) rail.value?.querySelector('.workbench-need-row.is-selected')?.scrollIntoView({ block: 'nearest' });
}, { flush: 'post' });
</script>

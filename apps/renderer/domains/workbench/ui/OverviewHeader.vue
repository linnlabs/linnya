<template>
  <PageSectionHeader class="workbench-header" size="compact" :title="title">
    <template #icon><GaugeIcon /></template>
    <template #tabs>
      <SegmentedTabs
        size="page"
        :aria-label="title"
        :model-value="page"
        :tabs="tabs"
        @update:model-value="selectPage"
      />
    </template>
    <template #actions>
      <OverviewDisplaySettings :page="page" />
    </template>
  </PageSectionHeader>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { PageSectionHeader, SegmentedTabs } from '@linnya/renderer-ui';
import { GaugeIcon } from '@linnya/renderer-ui/icons';
import { OVERVIEW_PAGES, type OverviewPage } from '../definitions/overviewDisplay';
import { useWorkbenchStore } from '../store/workbenchStore';
import OverviewDisplaySettings from './OverviewDisplaySettings.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const props = defineProps<{
  page: OverviewPage;
  /** 外部来件读取失败时总数不完整，不展示可能误导用户的数字。 */
  needsCountUnavailable?: boolean;
}>();
const emit = defineEmits<{ select: [page: OverviewPage] }>();
const { workbenchMessage } = useWorkbenchLocalization();
const store = useWorkbenchStore();
const title = computed(() => workbenchMessage('workbench.title'));

// 与侧栏读同一份汇总 `needs_user_count`（后端已合并来件），绝不手动把多个来源相加。
const tabs = computed(() => {
  const counts: Record<OverviewPage, number | undefined> = {
    needs: (store.isNeedsCountPartial || props.needsCountUnavailable) ? undefined : store.needsUserCount,
    projects: store.summary?.projects.length,
    activity: undefined,
  };
  return OVERVIEW_PAGES.map(id => ({
    id,
    label: workbenchMessage(`workbench.section.${id}`),
    count: counts[id] === 0 ? undefined : counts[id],
  }));
});

function selectPage(id: string): void {
  const page = OVERVIEW_PAGES.find(candidate => candidate === id);
  if (page) emit('select', page);
}
</script>

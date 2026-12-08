<!--
  “筛选”弹层的内容（文件页、对话页共用），由 ProjectOverviewFilterButton 放进它的浮层。
  选择框的菜单移到 body：浮层面板自带滚动裁切，菜单留在里面会被切掉。
  每个字段一行：字段名 ｜ 选择框 ｜ 清除，只有设了条件的行才显示清除（没设的行留出位置，选择框右沿对齐）。
  只能清除的条件（文件页的字段条件，多由 Agent 建）另成一组；有任何条件时底部给“清除全部条件”。
-->
<template>
  <div class="project-overview-filter-panel">
    <div class="project-overview-filter-panel__rows">
      <div v-for="row in rows" :key="row.id" class="project-overview-filter-panel__row">
        <span class="project-overview-filter-panel__label">{{ row.label }}</span>
        <CustomSelect
          class="project-overview-filter-panel__select"
          :model-value="row.value"
          :options="row.options"
          :trigger-aria-label="row.label"
          use-portal-to-body
          @update:model-value="value => emit('change', row.id, value)"
        />
        <IconButton
          size="xs"
          variant="ghost"
          :label="labels.clearRow(row.label)"
          class="project-overview-filter-panel__clear"
          :class="{ 'is-idle': !row.set }"
          :disabled="!row.set"
          @click="emit('clear', row.id)"
        >
          <CloseIcon />
        </IconButton>
      </div>
    </div>

    <template v-if="fixed.length > 0">
      <p class="project-overview-filter-panel__section">{{ labels.fixedHeading }}</p>
      <div
        v-for="(condition, index) in fixed"
        :key="condition.key"
        class="project-overview-filter-panel__row project-overview-filter-panel__row--fixed"
      >
        <span class="project-overview-filter-panel__condition" :title="condition.text">{{ condition.text }}</span>
        <IconButton
          size="xs"
          variant="ghost"
          :label="labels.clearCondition(condition.text)"
          @click="emit('clear-fixed', index)"
        >
          <CloseIcon />
        </IconButton>
      </div>
    </template>

    <div v-if="hasConditions" class="project-overview-filter-panel__foot">
      <BaseButton variant="plain" size="sm" @click="emit('clear-all')">{{ labels.clearAll }}</BaseButton>
    </div>
  </div>
</template>

<script setup lang="ts" generic="Id extends string">
import { computed } from 'vue';
import { BaseButton, CustomSelect, IconButton } from '@linnya/renderer-ui';
import { CloseIcon } from '@linnya/renderer-ui/icons';
import type { ProjectFilterPanelFixedCondition, ProjectFilterPanelRow } from '../definitions/projectOverviewToolbar';

export interface ProjectOverviewFilterPanelLabels {
  readonly clearRow: (label: string) => string;
  readonly clearCondition: (text: string) => string;
  readonly fixedHeading: string;
  readonly clearAll: string;
}

const props = withDefaults(defineProps<{
  rows: readonly ProjectFilterPanelRow<Id>[];
  fixed?: readonly ProjectFilterPanelFixedCondition[];
  labels: ProjectOverviewFilterPanelLabels;
}>(), { fixed: () => [] });

const emit = defineEmits<{
  change: [id: Id, value: string];
  clear: [id: Id];
  'clear-fixed': [index: number];
  'clear-all': [];
}>();

const hasConditions = computed(() => props.fixed.length > 0 || props.rows.some(row => row.set));
</script>

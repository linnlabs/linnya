<script setup lang="ts">
import type { BaseColumnIngestSource } from '@plugin/base/shared';
import { formatHeaderSourceLockTooltip } from '../functions/columnIngestSource';
import { ArrowSortIcon, FilterIcon, LockIcon, PersonIcon } from '@linnya/renderer-ui/icons';
import { formatGridMessage, type GridMessageKey, type GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';

/** 列头里的列名和它后面的状态标记（只读、筛选、排序）；冻结列与滚动列共用。 */
const props = defineProps<{
  column: BaseGridColumn;
  sortDirection: 'asc' | 'desc' | null;
  /** 当前筛选用到了这一列。 */
  filtered: boolean;
  translate: GridTranslateFn;
}>();

function tGrid(key: GridMessageKey): string {
  return formatGridMessage(props.translate, key);
}

function sourceLockTip(source: BaseColumnIngestSource): string {
  return formatHeaderSourceLockTooltip(props.translate, source);
}
</script>

<template>
  <span class="base-grid__header-title">
    <span class="base-grid__header-label">{{ column.label }}</span>
    <span
      v-if="column.agentLock"
      class="base-grid__header-lock"
      role="img"
      :aria-label="tGrid('base.grid.column.access.headerLocked')"
      :data-linnya-tooltip="tGrid('base.grid.column.access.headerLocked')"
      :data-header-agent-lock="column.agentLock"
    >
      <PersonIcon aria-hidden="true" />
    </span>
    <span
      v-if="column.ingestSource?.active"
      class="base-grid__header-lock base-grid__header-lock--source"
      role="img"
      tabindex="0"
      :aria-label="sourceLockTip(column.ingestSource)"
      :data-linnya-tooltip="sourceLockTip(column.ingestSource)"
      data-source-locked="true"
      :data-source-id="column.ingestSource.sourceId"
    >
      <LockIcon aria-hidden="true" />
    </span>
    <span
      v-if="filtered"
      class="base-grid__header-filter"
      role="img"
      :aria-label="tGrid('base.grid.column.filtered')"
      :data-linnya-tooltip="tGrid('base.grid.column.filtered')"
      :data-header-filtered="column.id"
    >
      <FilterIcon aria-hidden="true" />
    </span>
    <ArrowSortIcon
      v-if="sortDirection"
      :direction="sortDirection === 'asc' ? 'up' : 'down'"
      class="base-grid__header-sort-icon"
      :data-header-sort="sortDirection"
      aria-hidden="true"
    />
  </span>
</template>

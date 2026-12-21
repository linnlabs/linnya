<script setup lang="ts">
import { isNumberStorageColumn, type BaseStatistic } from '@plugin/base/shared';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { SplitGridColumnsResult } from '../functions/columnLayout';
import type { GridStatisticChoice } from '../functions/gridStatistics';
import type { VirtualColumnEntry } from '../orchestration/useGridColumnLayout';
import type { GridStatisticsSnapshot } from '../orchestration/useGridStatistics';
import BaseGridSummarySelect from './BaseGridSummarySelect.vue';

withDefaults(
  defineProps<{
    columnSplit: SplitGridColumnsResult;
    virtualColumns: readonly VirtualColumnEntry[];
    scrollLeft: number;
    selectedStatistics: Readonly<Record<string, BaseStatistic>>;
    snapshot: GridStatisticsSnapshot;
    loading: boolean;
    hasStatisticsPort: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  selectStatistic: [columnId: string, choice: GridStatisticChoice];
}>();
</script>

<template>
  <footer
    class="base-grid__summary-footer"
    data-grid-summary-footer="true"
    :data-statistics-loading="loading ? 'true' : undefined"
  >
    <div
      v-for="(frozenCol, frozenIdx) in columnSplit.frozenLeftColumns"
      :key="frozenCol.id"
      class="base-grid__summary-cell base-grid__summary-cell--frozen-left"
      :class="{
        'base-grid__summary-cell--frozen-last':
          frozenIdx === columnSplit.frozenLeftColumns.length - 1,
        'base-grid__summary-cell--frozen-extra': frozenIdx > 0,
        'base-grid__summary-cell--numeric': frozenIdx > 0 && isNumberStorageColumn(frozenCol.type),
      }"
      :style="{
        width: `${frozenIdx === 0 ? columnSplit.rowNumberColumnWidth + frozenCol.width : frozenCol.width}px`,
      }"
      :data-summary-column-id="frozenCol.id"
    >
      <span
        v-if="frozenIdx === 0"
        class="base-grid__record-count"
        data-grid-record-count="true"
        :data-record-count="snapshot.count"
      >
        {{ formatGridMessage(translate, 'base.grid.footer.recordCount', { count: snapshot.count }) }}
      </span>
      <BaseGridSummarySelect
        v-if="hasStatisticsPort"
        :class="{ 'base-grid__summary-select--compact': frozenIdx === 0 }"
        :column="frozenCol"
        :statistic="selectedStatistics[frozenCol.id] ?? null"
        :stats="snapshot.columns[frozenCol.id]"
        :loading="loading"
        :translate="translate"
        @select="emit('selectStatistic', frozenCol.id, $event)"
      />
    </div>

    <div class="base-grid__summary-track">
      <div
        class="base-grid__summary-track-inner"
        :style="{
          width: `${columnSplit.scrollableTotalWidth + columnSplit.actionColumnWidth}px`,
          transform: `translate3d(${-scrollLeft}px, 0, 0)`,
        }"
      >
        <div
          v-for="entry in virtualColumns"
          :key="entry.column.id"
          class="base-grid__summary-cell base-grid__summary-cell--virtual"
          :class="{
            'base-grid__summary-cell--numeric': isNumberStorageColumn(entry.column.type),
          }"
          :style="{
            width: `${entry.virtual.size}px`,
            transform: `translateX(${entry.offsetInTrack}px)`,
          }"
          :data-summary-column-id="entry.column.id"
        >
          <BaseGridSummarySelect
            v-if="hasStatisticsPort"
            :column="entry.column"
            :statistic="selectedStatistics[entry.column.id] ?? null"
            :stats="snapshot.columns[entry.column.id]"
            :loading="loading"
            :translate="translate"
            @select="emit('selectStatistic', entry.column.id, $event)"
          />
        </div>
      </div>
    </div>
  </footer>
</template>

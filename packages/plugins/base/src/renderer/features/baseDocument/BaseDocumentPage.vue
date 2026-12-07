<script setup lang="ts">
import { useLocalization } from '@app/localization';
import { SegmentedTabs } from '@linnya/renderer-ui';
import { baseText } from '../localization/messages';
import BaseTable from './BaseTable.vue';
import { useTableView } from './useTableView';
const { t } = useLocalization();
const { tabs, selected, projection, error, editorRegistry } = useTableView();
</script>
<template>
  <section v-if="projection" class="base-document">
    <SegmentedTabs
      v-if="tabs.length > 1 && projection.id"
      :model-value="projection.id"
      :tabs="tabs"
      :aria-label="t(baseText('base.document.views'))"
      @update:model-value="selected = $event"
    />
    <p v-for="ref in projection.invalidReferences" :key="ref.usage + ref.columnId" role="status">
      {{ t({ ...baseText(`base.view.invalid.${ref.usage}`), params: { field: ref.label } }) }}
    </p>
    <p v-if="error" role="alert">{{ error }}</p>
    <BaseTable
      v-else
      :key="projection.id"
      :table="projection.table"
      :columns="projection.columns"
      :editor-registry="editorRegistry"
      :row-height="projection.rowHeight"
      :empty-text="t(baseText('base.document.empty'))"
    />
  </section>
</template>

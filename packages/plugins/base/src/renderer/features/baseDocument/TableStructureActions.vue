<script setup lang="ts">
import {
  BaseButton,
  CustomSelect,
  CustomTextInput,
  CustomTextarea,
  Modal,
} from '@linnya/renderer-ui';
import { useSharedComponentLocalization } from '@linnya/renderer-ui/localization';
import { computed } from 'vue';
import { listColumnTypeSelectOptions, type BaseGridTableSource } from '../grid';
import { useTableStructure } from './useTableStructure';
const props = defineProps<{ table: BaseGridTableSource; translate: (key: string) => string }>();
const {
  open,
  busy,
  error,
  name,
  type,
  options,
  target,
  tables,
  choice,
  start,
  addColumn,
  addRow,
  similarName,
} = useTableStructure(() => props.table);
const { sharedComponentMessage } = useSharedComponentLocalization();
const types = computed(() => listColumnTypeSelectOptions(props.translate));
const targets = computed(() => tables.value.map(t => ({ value: t.id, text: t.name })));
</script>
<template>
  <div class="base-document__actions">
    <BaseButton size="sm" variant="ghost" @click="start">{{
      sharedComponentMessage('shared.dataGrid.addColumn')
    }}</BaseButton>
    <BaseButton
      v-if="table.columnIds.length"
      size="sm"
      variant="ghost"
      :disabled="busy"
      @click="addRow"
      >{{ sharedComponentMessage('shared.dataGrid.addRow') }}</BaseButton
    >
    <p v-if="error && !open" role="alert">{{ error }}</p>
  </div>
  <Modal
    v-if="open"
    :is-visible="true"
    :title="sharedComponentMessage('shared.dataGrid.addColumn')"
    width="400px"
    @close="open = false"
  >
    <div class="base-document__fields">
      <label>{{ translate('base.document.columnName') }}<CustomTextInput v-model="name" /></label>
      <label
        >{{ translate('base.document.columnType')
        }}<CustomSelect v-model="type" :options="types" use-portal-to-body
      /></label>
      <label v-if="type === 'relation'"
        >{{ translate('base.document.targetTable')
        }}<CustomSelect v-model="target" :options="targets" use-portal-to-body
      /></label>
      <label v-if="choice"
        >{{ translate('base.document.options') }}<CustomTextarea v-model="options"
      /></label>
      <p v-if="error" role="alert">{{ error }}</p>
    </div>
    <template #footer
      ><BaseButton
        variant="primary"
        size="sm"
        :disabled="!name.trim() || busy"
        @click="addColumn(similarName === name)"
        >{{
          translate(
            similarName === name ? 'base.document.createSimilar' : 'base.grid.action.confirm'
          )
        }}</BaseButton
      ></template
    >
  </Modal>
</template>

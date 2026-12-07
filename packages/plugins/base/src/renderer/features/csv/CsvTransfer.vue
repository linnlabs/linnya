<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  ActionButtons,
  BaseButton,
  CustomCheckbox,
  CustomSelect,
  Modal,
} from '@linnya/renderer-ui';
import { useLocalization } from '@app/localization';
import { gridMessage } from '../localization/messages';
import { useCsvTransfer } from './useCsvTransfer';
import { csvColumnRows } from './csvPresentation';
const props = defineProps<{ containerId: string; viewId?: string }>();
const { t } = useLocalization();
const label = (key: string) => t(gridMessage(`base.csv.${key}`));
const {
  mode,
  preview,
  initial,
  choices,
  skipInvalid,
  skipped,
  setChoice,
  mappingValid,
  busy,
  importing,
  error,
  summary,
  committed,
  fileName,
  start,
  choose,
  run,
  cancel,
  dismiss,
} = useCsvTransfer(props, label);
const fileInput = ref<HTMLInputElement | null>(null);
const columnRows = computed(() =>
  initial.value
    ? csvColumnRows(initial.value, choices.value, label, type =>
        t(gridMessage(`base.grid.columnType.${type}`))
      )
    : []
);
const completed = computed(() => !!summary.value && !!skipped.value.length);
defineExpose({ openImport: () => start('import') });
</script>
<template>
  <div class="base-document__actions">
    <BaseButton size="sm" variant="ghost" @click="start('import')">{{ label('import') }}</BaseButton
    ><BaseButton size="sm" variant="ghost" @click="start('export')">{{
      label('export')
    }}</BaseButton
    ><span v-if="summary" class="base-csv__done" role="status">{{ summary }}</span>
  </div>
  <Modal
    v-if="mode"
    :is-visible="true"
    :title="label(mode)"
    width="640px"
    max-height="720px"
    :close-on-esc="!busy"
    :close-on-overlay-click="!busy"
    @close="dismiss"
  >
    <div class="base-csv">
      <template v-if="completed">
        <p role="status">{{ summary }} · {{ label('skippedRows') }} {{ skipped.length }}</p>
        <ul class="base-csv__issues">
          <li v-for="issue in skipped" :key="issue.row">{{ issue.row }} · {{ issue.reason }}</li>
        </ul>
      </template>
      <template v-else-if="mode === 'import'">
        <div class="base-csv__field">
          <span class="base-csv__label">{{ label('file') }}</span>
          <div class="base-csv__value">
            <input
              ref="fileInput"
              class="base-csv__file-input"
              type="file"
              accept=".csv,text/csv"
              hidden
              @change="choose"
            />
            <BaseButton
              size="md"
              variant="secondary"
              :disabled="busy"
              @click="fileInput?.click()"
              >{{ label('chooseFile') }}</BaseButton
            >
            <span v-if="fileName" class="base-csv__file-name">{{ fileName }}</span>
          </div>
        </div>
        <template v-if="preview">
          <p class="base-csv__summary">
            {{ preview.count }} {{ label('rows') }} · {{ label('invalid') }}
            {{ preview.invalidCells }}
          </p>
          <CustomCheckbox
            v-if="preview.invalidCells"
            v-model="skipInvalid"
            :disabled="busy || committed > 0"
            >{{ label('skipInvalid') }}</CustomCheckbox
          >
          <ul v-if="preview.issues.length" class="base-csv__issues">
            <li v-for="issue in preview.issues" :key="`${issue.row}:${issue.column}`">
              {{ issue.row }} · {{ issue.column }} · {{ issue.reason }}
            </li>
          </ul>
          <section class="base-csv__section">
            <h3 class="base-csv__heading">{{ label('columns') }}</h3>
            <div v-for="row in columnRows" :key="row.name" class="base-csv__field">
              <span class="base-csv__label base-csv__column-name">{{ row.name }}</span>
              <CustomSelect
                :model-value="row.choice"
                :options="row.options"
                :disabled="busy || committed > 0"
                :trigger-aria-label="row.name"
                :use-portal-to-body="true"
                @update:model-value="value => setChoice(row.name, value)"
              />
            </div>
          </section>
          <section class="base-csv__section">
            <h3 class="base-csv__heading">{{ label('sample') }}</h3>
            <div class="base-csv__sample" data-linnya-scrollbar="small">
              <table>
                <thead>
                  <tr>
                    <th v-for="column in preview.columns" :key="column.name">{{ column.name }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(row, i) in preview.sample" :key="i">
                    <td v-for="(value, j) in row" :key="j">{{ value }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </template>
      </template>
      <p v-else class="base-csv__summary">{{ label('loss') }}</p>
      <p v-if="importing && preview" class="base-csv__progress" role="status">
        {{ committed }} / {{ preview.count }} {{ label('rows') }}
      </p>
      <p v-if="error" class="base-csv__error" role="alert">{{ error }}</p>
    </div>
    <template #footer>
      <BaseButton v-if="completed" @click="dismiss">{{ label('close') }}</BaseButton>
      <ActionButtons
        v-else
        class="base-csv__footer"
        :primary-action-text="label(mode)"
        :secondary-action-text="importing ? label('cancel') : label('dismiss')"
        :is-primary-action-disabled="
          busy ||
          (mode === 'import' &&
            (!preview || !mappingValid || (preview.invalidCells > 0 && !skipInvalid)))
        "
        :is-secondary-action-disabled="busy && !importing"
        @primary-click="run"
        @secondary-click="cancel"
      />
    </template>
  </Modal>
</template>

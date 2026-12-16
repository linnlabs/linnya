<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  ActionButtons,
  BaseButton,
  CustomCheckbox,
  CustomSelect,
  Modal,
} from '@linnya/renderer-ui';
import { useHistoryTime, useLocalization } from '@app/localization';
import { CSV_UNDO_MAX_ROWS, type BaseCsvSkippedRow } from '../../../shared/definitions/csv';
import { baseText, gridMessage } from '../localization/messages';
import type { CsvMessageKey } from './csvMessages';
import {
  csvColumnRows,
  csvCountParts,
  csvCountSummaryText,
  csvImportExceedsUndoLimit,
  csvImportFailureText,
  csvIssueKey,
  csvIssueText,
  csvMatchTargets,
  csvPreviewCounts,
  csvSkippedIssues,
  csvUnlistedIssueCount,
  type CsvIssueFormatContext,
} from './csvPresentation';
import { useCsvTransfer } from './useCsvTransfer';

const props = defineProps<{ containerId: string; viewId?: string }>();
const { t } = useLocalization();
const { historyTime } = useHistoryTime();
const label = (key: string) => t(gridMessage(`base.csv.${key}`));
const text = (key: CsvMessageKey, params?: Readonly<Record<string, string | number>>) =>
  t(params ? { ...baseText(key), params } : baseText(key));

const {
  mode,
  preview,
  initial,
  choices,
  percentReadings,
  percentPending,
  setPercentReading,
  matchField,
  setMatch,
  skipInvalid,
  skipped,
  importResult,
  setChoice,
  mappingValid,
  busy,
  importing,
  error,
  committed,
  fileName,
  start,
  choose,
  run,
  cancel,
  dismiss,
} = useCsvTransfer(props, label, {
  formatSummary: counts => csvCountSummaryText(counts, text, 'result'),
  formatFailure: result => csvImportFailureText(result, issueFormatContext.value),
});

const fileInput = ref<HTMLInputElement | null>(null);
const columnRows = computed(() =>
  initial.value
    ? csvColumnRows(initial.value, choices.value, label, type =>
        t(gridMessage(`base.grid.columnType.${type}`))
      )
    : []
);
/** 预检按当前映射算出的、每个 CSV 列里不带 % 的百分比格子数；只有大于 0 的列要选读法。 */
const plainPercentCells = computed(
  () => new Map((preview.value?.columns ?? []).map(c => [c.name, c.plainPercentCells]))
);
/** 当前映射下每个 CSV 源表头对应的目标列类型，供 invalid_cell 生成本地化格式说明。 */
const columnTypes = computed(
  () => new Map((preview.value?.columns ?? []).map(c => [c.name, c.type]))
);
const issueFormatContext = computed<CsvIssueFormatContext>(() => ({
  text,
  columnTypeLabel(columnName) {
    const type = columnTypes.value.get(columnName);
    return type ? t(gridMessage(`base.grid.columnType.${type}`)) : undefined;
  },
  formatTime(timestamp) {
    return historyTime(timestamp);
  },
}));
const percentReadingOptions = computed(() => [
  { value: 'percent', text: label('percentAsPercent') },
  { value: 'fraction', text: label('percentAsFraction') },
]);
const matchTargets = computed(() =>
  initial.value ? csvMatchTargets(initial.value, choices.value) : []
);
const matchOptions = computed(() => [
  { value: '', text: text('base.csv.matchNone') },
  ...matchTargets.value.map(target => ({
    value: target.fieldId,
    text: target.unique
      ? `${target.label} · ${text('base.csv.matchUnique')}`
      : target.label,
  })),
]);
/**
 * 选中匹配列后显示更新规则说明；若该列允许重复，补充说明一对多时会跳过。
 */
const matchHint = computed(() => {
  const chosen = matchTargets.value.find(target => target.fieldId === matchField.value);
  if (!chosen) return '';
  return text(chosen.unique ? 'base.csv.matchHintUnique' : 'base.csv.matchHintPlain');
});
const previewCounts = computed(() => (preview.value ? csvPreviewCounts(preview.value) : null));
const previewCountParts = computed(() =>
  previewCounts.value ? csvCountParts(previewCounts.value, text, 'preview') : null
);
const undoUnavailable = computed(() =>
  previewCounts.value ? csvImportExceedsUndoLimit(previewCounts.value) : false
);
const skippedRowCount = computed(() => previewCounts.value?.skipped ?? 0);
const unlistedIssues = computed(() => (preview.value ? csvUnlistedIssueCount(preview.value) : 0));
const resultCountParts = computed(() =>
  importResult.value ? csvCountParts(importResult.value, text, 'result') : null
);
const skippedIssues = computed(() => csvSkippedIssues(skipped.value));
const completed = computed(
  () => mode.value === 'import' && !!importResult.value && skipped.value.length > 0
);

function formatIssue(issue: BaseCsvSkippedRow): string {
  return csvIssueText(issue, issueFormatContext.value);
}

defineExpose({ openImport: () => start('import') });
</script>
<template>
  <div class="base-document__actions">
    <BaseButton size="sm" variant="ghost" @click="start('import')">{{ label('import') }}</BaseButton
    ><BaseButton size="sm" variant="ghost" @click="start('export')">{{
      label('export')
    }}</BaseButton>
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
        <p
          v-if="resultCountParts"
          class="base-csv__summary"
          role="status"
          data-csv-result-summary="true"
        >
          {{ resultCountParts.total
          }}<template v-for="item in resultCountParts.items" :key="item">
            · <span class="base-csv__count">{{ item }}</span></template
          >
        </p>
        <ul class="base-csv__issues" data-csv-result-issues="true">
          <li v-for="(issue, index) in skippedIssues" :key="csvIssueKey(issue, index)">
            {{ formatIssue(issue) }}
          </li>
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
          <div class="base-csv__field" data-csv-match="true">
            <span class="base-csv__label">{{ text('base.csv.matchLabel') }}</span>
            <CustomSelect
              :model-value="matchField ?? ''"
              :options="matchOptions"
              :disabled="busy || committed > 0"
              :trigger-aria-label="text('base.csv.matchLabel')"
              :use-portal-to-body="true"
              @update:model-value="setMatch"
            />
          </div>
          <p v-if="matchHint" class="base-csv__hint" data-csv-match-hint="true">{{ matchHint }}</p>
          <p v-if="previewCountParts" class="base-csv__summary" data-csv-summary="true">
            {{ previewCountParts.total
            }}<template v-for="item in previewCountParts.items" :key="item">
              · <span class="base-csv__count">{{ item }}</span></template
            >
          </p>
          <p v-if="undoUnavailable" class="base-csv__hint" data-csv-undo-limit-hint="true">
            {{ text('base.csv.undoUnavailableHint', { limit: CSV_UNDO_MAX_ROWS }) }}
          </p>
          <CustomCheckbox
            v-if="skippedRowCount > 0"
            v-model="skipInvalid"
            :disabled="busy || committed > 0"
            data-csv-skip-invalid="true"
            >{{
              text(skippedRowCount === 1 ? 'base.csv.skipRowOne' : 'base.csv.skipRows', {
                count: skippedRowCount,
              })
            }}</CustomCheckbox
          >
          <ul v-if="preview.issues.length" class="base-csv__issues" data-csv-issues="true">
            <li v-for="(issue, index) in preview.issues" :key="csvIssueKey(issue, index)">
              {{ formatIssue(issue) }}
            </li>
            <li v-if="unlistedIssues > 0" class="base-csv__issues-more" data-csv-issues-more="true">
              {{ text('base.csv.issuesUnlisted', { count: unlistedIssues }) }}
            </li>
          </ul>
          <section class="base-csv__section">
            <h3 class="base-csv__heading">{{ label('columns') }}</h3>
            <template v-for="row in columnRows" :key="row.name">
              <div class="base-csv__field">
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
              <div
                v-if="(plainPercentCells.get(row.name) ?? 0) > 0"
                class="base-csv__field base-csv__percent-reading"
              >
                <span class="base-csv__label">
                  {{ plainPercentCells.get(row.name) }} {{ label('percentPlainCells') }}
                </span>
                <CustomSelect
                  :model-value="percentReadings[row.name] ?? null"
                  :options="percentReadingOptions"
                  :placeholder="label('percentChoose')"
                  :disabled="busy || committed > 0"
                  :trigger-aria-label="`${row.name} · ${label('percentPlainCells')}`"
                  :use-portal-to-body="true"
                  @update:model-value="value => setPercentReading(row.name, value)"
                />
              </div>
            </template>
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
      <div v-if="completed" class="base-csv__footer">
        <BaseButton @click="dismiss">{{ label('close') }}</BaseButton>
      </div>
      <ActionButtons
        v-else
        class="base-csv__footer"
        :primary-action-text="label(mode)"
        :secondary-action-text="importing ? label('cancel') : label('dismiss')"
        :is-primary-action-disabled="
          busy ||
          (mode === 'import' &&
            (!preview ||
              !mappingValid ||
              percentPending ||
              (skippedRowCount > 0 && !skipInvalid)))
        "
        :is-secondary-action-disabled="busy && !importing"
        @primary-click="run"
        @secondary-click="cancel"
      />
    </template>
  </Modal>
</template>

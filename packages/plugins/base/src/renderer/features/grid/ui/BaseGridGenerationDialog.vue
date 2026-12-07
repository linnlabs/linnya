<script setup lang="ts">
import {
  BaseButton,
  CustomCheckbox,
  CustomRadio,
  CustomSelect,
  CustomTextarea,
  CustomTextInput,
  Modal,
  SegmentedTabs,
  TagChip,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { SettingsIcon } from '@linnya/renderer-ui/icons';
import type { BaseGenerationScope, BaseGenerationSettings } from '@plugin/base/shared';
import { computed, ref, watch } from 'vue';
import {
  defaultGenerationTranslate,
  formatGenerationMessage,
  type GenerationMessageKey,
} from '../definitions/generationMessages';
import { formatGridMessage, type GridMessageKey, type GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import {
  GENERATION_IMAGE_ASPECT_RATIOS,
  GENERATION_IMAGE_COUNTS,
  GENERATION_SINGLE_BATCH_LIMIT,
  buildGenerationSettingsFromDraft,
  defaultSampleLimitForKind,
  estimateGenerationScopeRows,
  listReferenceEligibleColumns,
  type GenerationKind,
  type GenerationRolloutScopeKind,
} from '../functions/gridGeneration';
import type { ActiveGenerationBatch, ActiveGenerationDialog } from '../orchestration/useGridGeneration';

const props = withDefaults(
  defineProps<{
    dialog: ActiveGenerationDialog | null;
    table: BaseGridTableSource;
    allColumns: readonly BaseGridColumn[];
    totalRowCount: number;
    selectedRowIds: readonly string[];
    staleCount: number;
    activeBatch: ActiveGenerationBatch | null;
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGenerationTranslate,
  }
);

const emit = defineEmits<{
  close: [];
  submitCreateAndSample: [
    payload: {
      readonly name: string;
      readonly settings: BaseGenerationSettings;
      readonly sampleLimit: number;
    },
  ];
  submitRollout: [columnId: string, scope: BaseGenerationScope];
  saveSettings: [columnId: string, settings: BaseGenerationSettings];
  openModelSettings: [kind: GenerationKind];
}>();

function tGen(
  key: GenerationMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatGenerationMessage(props.translate, key, params);
}

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const kind = ref<GenerationKind>('text');
const columnName = ref('');
const nameTouched = ref(false);
const inputColumnIds = ref<string[]>([]);
const template = ref('{{1}}');
const aspectRatio = ref('1:1');
const imageCount = ref(1);
const referenceColumnId = ref('');
const referenceFieldId = ref('');
const sampleMode = ref<'default' | 'one'>('default');
const scopeKind = ref<GenerationRolloutScopeKind>('empty');
const validationError = ref<string | null>(null);

watch(
  () => props.dialog,
  dlg => {
    validationError.value = null;
    if (!dlg) return;
    if (dlg.mode === 'create') {
      kind.value = dlg.initialKind;
      nameTouched.value = false;
      columnName.value = tGen(
        dlg.initialKind === 'image'
          ? 'base.grid.generation.defaultImageName'
          : 'base.grid.generation.defaultTextName',
        { column: dlg.sourceColumn.label }
      );
      inputColumnIds.value = [dlg.sourceColumn.id];
      template.value = '{{1}}';
      aspectRatio.value = '1:1';
      imageCount.value = 1;
      referenceColumnId.value = '';
      referenceFieldId.value = '';
      sampleMode.value = 'default';
      return;
    }
    const existing = dlg.column.generation?.settings;
    if (existing) {
      kind.value = existing.kind;
      inputColumnIds.value = [...existing.inputColumnIds];
      template.value = existing.template;
      if (existing.kind === 'image') {
        aspectRatio.value =
          existing.shape.kind === 'aspect_ratio' ? existing.shape.aspectRatio : '1:1';
        imageCount.value = existing.count;
        referenceColumnId.value = existing.referenceColumnId ?? '';
        referenceFieldId.value = existing.referenceFieldId ?? '';
      }
    }
    sampleMode.value = 'default';
    scopeKind.value = props.staleCount > 0 ? 'stale' : 'empty';
  },
  { immediate: true }
);

watch(kind, nextKind => {
  if (props.dialog?.mode === 'create' && !nameTouched.value) {
    columnName.value = tGen(
      nextKind === 'image'
        ? 'base.grid.generation.defaultImageName'
        : 'base.grid.generation.defaultTextName',
      { column: props.dialog.sourceColumn.label }
    );
  }
});

const kindTabs = computed(() => [
  { id: 'text', label: tGen('base.grid.generation.kindText') },
  { id: 'image', label: tGen('base.grid.generation.kindImage') },
]);

const aspectRatioOptions = computed<readonly CustomSelectOption<string>[]>(() =>
  GENERATION_IMAGE_ASPECT_RATIOS.map(ratio => ({ value: ratio, text: ratio }))
);

const imageCountOptions = computed<readonly CustomSelectOption<number>[]>(() =>
  GENERATION_IMAGE_COUNTS.map(n => ({ value: n, text: String(n) }))
);

const referenceColumns = computed(() =>
  listReferenceEligibleColumns(
    props.allColumns,
    props.dialog && props.dialog.mode !== 'create' ? props.dialog.column.id : undefined
  )
);

const referenceColumnOptions = computed<readonly CustomSelectOption<string>[]>(() => [
  { value: '', text: tGen('base.grid.generation.referenceColumnNone') },
  ...referenceColumns.value.map(col => ({ value: col.id, text: col.label })),
]);

const selectedReferenceIsRelation = computed(() => {
  if (!referenceColumnId.value) return false;
  return referenceColumns.value.find(c => c.id === referenceColumnId.value)?.type === 'relation';
});

const inputEligibleColumns = computed(() => {
  const excludeId =
    props.dialog && props.dialog.mode !== 'create' ? props.dialog.column.id : undefined;
  return props.allColumns.filter(col => col.id !== excludeId);
});

const defaultSampleCount = computed(() => defaultSampleLimitForKind(kind.value));
const effectiveSampleLimit = computed(() =>
  sampleMode.value === 'one' ? 1 : defaultSampleCount.value
);

const unavailableModelReason = computed<string | null>(() => {
  const avail = props.table.generationAvailability;
  const fromAvail =
    kind.value === 'image'
      ? avail?.imageModelUnavailableReason ?? null
      : avail?.textModelUnavailableReason ?? null;
  if (fromAvail) return fromAvail;
  if (props.dialog?.modelMissingKind === kind.value && props.dialog.errorReason) {
    return props.dialog.errorReason;
  }
  return null;
});

const scopeEstimate = computed(() => {
  const completedSample =
    props.activeBatch && props.activeBatch.columnId === (props.dialog?.mode === 'run' ? props.dialog.column.id : '')
      ? props.activeBatch.stats.completed
      : 0;
  return estimateGenerationScopeRows({
    scopeKind: scopeKind.value,
    totalViewRows: props.totalRowCount,
    selectedRowCount: props.selectedRowIds.length,
    staleCount: props.staleCount,
    estimatedEmptyCount: Math.max(0, props.totalRowCount - completedSample),
  });
});

const dialogTitle = computed(() => {
  const dlg = props.dialog;
  if (!dlg) return '';
  if (dlg.mode === 'create') {
    return tGen('base.grid.generation.createTitle', { column: dlg.sourceColumn.label });
  }
  if (dlg.mode === 'run') {
    return tGen('base.grid.generation.runTitle', { column: dlg.column.label });
  }
  return tGen('base.grid.generation.configureTitle', { column: dlg.column.label });
});

function toggleInputColumn(colId: string): void {
  const current = inputColumnIds.value;
  if (current.includes(colId)) {
    inputColumnIds.value = current.filter(id => id !== colId);
  } else {
    inputColumnIds.value = [...current, colId];
  }
}

function insertToken(index: number): void {
  const token = `{{${index + 1}}}`;
  template.value = template.value.trim().length > 0 ? `${template.value} ${token}` : token;
}

function onNameInput(val: string): void {
  nameTouched.value = true;
  columnName.value = val;
}

function buildValidatedSettings(): BaseGenerationSettings | null {
  validationError.value = null;
  if (props.dialog?.mode === 'create' && !columnName.value.trim()) {
    validationError.value = tGen('base.grid.generation.validationEmptyName');
    return null;
  }
  if (inputColumnIds.value.length === 0) {
    validationError.value = tGen('base.grid.generation.validationNoInputs');
    return null;
  }
  if (!template.value.trim()) {
    validationError.value = tGen('base.grid.generation.validationEmptyPrompt');
    return null;
  }
  return buildGenerationSettingsFromDraft({
    kind: kind.value,
    inputColumnIds: inputColumnIds.value,
    template: template.value,
    aspectRatio: aspectRatio.value,
    imageCount: imageCount.value,
    referenceColumnId: referenceColumnId.value,
    referenceFieldId: referenceFieldId.value,
  });
}

function handleCreateSubmit(): void {
  const settings = buildValidatedSettings();
  if (!settings) return;
  emit('submitCreateAndSample', {
    name: columnName.value.trim(),
    settings,
    sampleLimit: effectiveSampleLimit.value,
  });
}

function handleSaveConfigure(): void {
  if (props.dialog?.mode !== 'configure') return;
  const settings = buildValidatedSettings();
  if (!settings) return;
  emit('saveSettings', props.dialog.column.id, settings);
}

function handleRunSample(): void {
  if (props.dialog?.mode !== 'run') return;
  emit('submitRollout', props.dialog.column.id, {
    kind: 'sample',
    limit: effectiveSampleLimit.value,
  });
}

function handleRunRollout(): void {
  if (props.dialog?.mode !== 'run') return;
  const scope: BaseGenerationScope =
    scopeKind.value === 'selected'
      ? { kind: 'selected', rowIds: [...props.selectedRowIds].slice(0, GENERATION_SINGLE_BATCH_LIMIT) }
      : { kind: scopeKind.value };
  emit('submitRollout', props.dialog.column.id, scope);
}
</script>

<template>
  <Modal
    v-if="dialog"
    :is-visible="true"
    :title="dialogTitle"
    width="560px"
    @close="emit('close')"
  >
    <div class="base-grid-gen__dialog" :data-generation-dialog="dialog.mode">
      <!-- 建列 & 编辑设置共用字段 -->
      <template v-if="dialog.mode === 'create' || dialog.mode === 'configure'">
        <div v-if="dialog.mode === 'create'" class="base-grid-gen__field">
          <span class="base-grid-gen__label">{{ tGen('base.grid.generation.kindLabel') }}</span>
          <SegmentedTabs
            :model-value="kind"
            :tabs="kindTabs"
            :aria-label="tGen('base.grid.generation.kindLabel')"
            data-generation-kind-tabs="true"
            @update:model-value="kind = $event === 'image' ? 'image' : 'text'"
          />
        </div>

        <label v-if="dialog.mode === 'create'" class="base-grid-gen__field">
          <span class="base-grid-gen__label">{{ tGen('base.grid.generation.columnNameLabel') }}</span>
          <CustomTextInput
            :model-value="columnName"
            :placeholder="tGen('base.grid.generation.columnNamePlaceholder')"
            :disabled="dialog.busy"
            data-generation-name-input="true"
            @update:model-value="onNameInput"
          />
        </label>

        <!-- 缺少模型配置：原样显示后端原因，并给出只派发事件的“去配置”入口位 -->
        <div
          v-if="unavailableModelReason"
          class="base-grid-gen__model-alert"
          role="alert"
          data-generation-model-unavailable="true"
        >
          <span class="base-grid-gen__model-alert-text">{{ unavailableModelReason }}</span>
          <BaseButton
            variant="secondary"
            size="sm"
            data-generation-configure-model="true"
            @click="emit('openModelSettings', kind)"
          >
            <template #icon><SettingsIcon /></template>
            {{ tGen('base.grid.generation.openModelSettings') }}
          </BaseButton>
        </div>

        <div class="base-grid-gen__field">
          <span class="base-grid-gen__label">{{ tGen('base.grid.generation.inputColumnsLabel') }}</span>
          <div class="base-grid-gen__inputs-list">
            <div
              v-for="col in inputEligibleColumns"
              :key="col.id"
              class="base-grid-gen__input-option"
              :data-generation-input-col="col.id"
              @click="toggleInputColumn(col.id)"
            >
              <CustomCheckbox :model-value="inputColumnIds.includes(col.id)" />
              <span>{{ col.label }}</span>
            </div>
          </div>
          <div v-if="inputColumnIds.length > 0" class="base-grid-gen__token-chips">
            <TagChip
              v-for="(colId, idx) in inputColumnIds"
              :key="colId"
              :label="`{{${idx + 1}}} ${allColumns.find(c => c.id === colId)?.label ?? colId}`"
              clickable
              @click="insertToken(idx)"
            />
          </div>
        </div>

        <label class="base-grid-gen__field">
          <span class="base-grid-gen__label">{{ tGen('base.grid.generation.promptLabel') }}</span>
          <CustomTextarea
            :model-value="template"
            :placeholder="tGen('base.grid.generation.promptPlaceholder')"
            :rows="3"
            :disabled="dialog.busy"
            data-generation-prompt-input="true"
            @update:model-value="template = $event"
          />
        </label>

        <div v-if="kind === 'image'" class="base-grid-gen__image-grid">
          <label class="base-grid-gen__field">
            <span class="base-grid-gen__label">{{ tGen('base.grid.generation.imageShapeLabel') }}</span>
            <CustomSelect
              :model-value="aspectRatio"
              :options="aspectRatioOptions"
              :disabled="dialog.busy"
              use-portal-to-body
              @update:model-value="aspectRatio = $event"
            />
          </label>
          <label class="base-grid-gen__field">
            <span class="base-grid-gen__label">{{ tGen('base.grid.generation.imageCountLabel') }}</span>
            <CustomSelect
              :model-value="imageCount"
              :options="imageCountOptions"
              :disabled="dialog.busy"
              use-portal-to-body
              @update:model-value="imageCount = $event"
            />
          </label>
          <label class="base-grid-gen__field base-grid-gen__field--wide">
            <span class="base-grid-gen__label">
              {{ tGen('base.grid.generation.referenceColumnLabel') }}
            </span>
            <CustomSelect
              :model-value="referenceColumnId"
              :options="referenceColumnOptions"
              :disabled="dialog.busy"
              use-portal-to-body
              @update:model-value="referenceColumnId = $event"
            />
          </label>
          <label
            v-if="selectedReferenceIsRelation"
            class="base-grid-gen__field base-grid-gen__field--wide"
          >
            <span class="base-grid-gen__label">
              {{ tGen('base.grid.generation.referenceFieldLabel') }}
            </span>
            <CustomTextInput
              :model-value="referenceFieldId"
              :disabled="dialog.busy"
              @update:model-value="referenceFieldId = $event"
            />
          </label>
        </div>

        <div v-if="dialog.mode === 'create'" class="base-grid-gen__field">
          <span class="base-grid-gen__label">
            {{ tGen('base.grid.generation.sampleSectionLabel') }}
          </span>
          <div class="base-grid-gen__radio-row">
            <CustomRadio
              :model-value="sampleMode"
              value="default"
              name="gen-sample-size"
              data-generation-sample-default="true"
              @update:model-value="sampleMode = $event"
            >
              {{ tGen('base.grid.generation.sampleDefault', { count: defaultSampleCount }) }}
            </CustomRadio>
            <CustomRadio
              :model-value="sampleMode"
              value="one"
              name="gen-sample-size"
              data-generation-sample-one="true"
              @update:model-value="sampleMode = $event"
            >
              {{ tGen('base.grid.generation.sampleOne') }}
            </CustomRadio>
          </div>
        </div>
      </template>

      <!-- 试跑后铺开 / 批量生成 -->
      <template v-else-if="dialog.mode === 'run'">
        <div
          v-if="unavailableModelReason"
          class="base-grid-gen__model-alert"
          role="alert"
          data-generation-model-unavailable="true"
        >
          <span class="base-grid-gen__model-alert-text">{{ unavailableModelReason }}</span>
          <BaseButton
            variant="secondary"
            size="sm"
            data-generation-configure-model="true"
            @click="emit('openModelSettings', kind)"
          >
            <template #icon><SettingsIcon /></template>
            {{ tGen('base.grid.generation.openModelSettings') }}
          </BaseButton>
        </div>

        <div
          v-if="activeBatch && activeBatch.isSample"
          class="base-grid-gen__sample-card"
          data-generation-sample-summary="true"
        >
          <div class="base-grid-gen__sample-title">
            {{
              tGen('base.grid.generation.samplePreviewTitle', {
                done: activeBatch.stats.completed,
                total: activeBatch.stats.total,
              })
            }}
          </div>
          <p class="base-grid-gen__hint">{{ tGen('base.grid.generation.samplePreviewHint') }}</p>
        </div>

        <div class="base-grid-gen__field">
          <span class="base-grid-gen__label">{{ tGen('base.grid.generation.scopeLabel') }}</span>
          <div class="base-grid-gen__radio-col">
            <CustomRadio
              :model-value="scopeKind"
              value="empty"
              name="gen-rollout-scope"
              data-generation-scope="empty"
              @update:model-value="scopeKind = $event"
            >
              {{ tGen('base.grid.generation.scopeEmpty') }}
            </CustomRadio>
            <CustomRadio
              :model-value="scopeKind"
              value="selected"
              name="gen-rollout-scope"
              :disabled="selectedRowIds.length === 0"
              data-generation-scope="selected"
              @update:model-value="scopeKind = $event"
            >
              {{ tGen('base.grid.generation.scopeSelected', { count: selectedRowIds.length }) }}
            </CustomRadio>
            <CustomRadio
              :model-value="scopeKind"
              value="all"
              name="gen-rollout-scope"
              data-generation-scope="all"
              @update:model-value="scopeKind = $event"
            >
              {{ tGen('base.grid.generation.scopeAll') }}
            </CustomRadio>
            <CustomRadio
              :model-value="scopeKind"
              value="stale"
              name="gen-rollout-scope"
              :disabled="staleCount === 0"
              data-generation-scope="stale"
              @update:model-value="scopeKind = $event"
            >
              {{ tGen('base.grid.generation.scopeStale', { count: staleCount }) }}
            </CustomRadio>
          </div>
        </div>

        <p class="base-grid-gen__estimate" data-generation-estimate="true">
          {{ tGen('base.grid.generation.estimatedRows', { count: scopeEstimate.count }) }}
        </p>

        <p
          v-if="scopeEstimate.exceedsBatchLimit"
          class="base-grid-gen__warning"
          role="status"
          data-generation-over-limit="true"
        >
          {{
            tGen('base.grid.generation.overBatchLimitNotice', {
              count: scopeEstimate.count,
              limit: GENERATION_SINGLE_BATCH_LIMIT,
            })
          }}
        </p>

        <div class="base-grid-gen__radio-row">
          <CustomRadio
            :model-value="sampleMode"
            value="default"
            name="gen-run-sample"
            @update:model-value="sampleMode = $event"
          >
            {{ tGen('base.grid.generation.sampleDefault', { count: defaultSampleCount }) }}
          </CustomRadio>
          <CustomRadio
            :model-value="sampleMode"
            value="one"
            name="gen-run-sample"
            @update:model-value="sampleMode = $event"
          >
            {{ tGen('base.grid.generation.sampleOne') }}
          </CustomRadio>
        </div>
      </template>

      <p
        v-if="validationError || (dialog.errorReason && !unavailableModelReason)"
        class="base-grid__dialog-error"
        role="alert"
      >
        {{ validationError ?? dialog.errorReason }}
      </p>
    </div>

    <template #footer>
      <div class="base-grid__dialog-footer">
        <BaseButton variant="secondary" size="sm" :disabled="dialog.busy" @click="emit('close')">
          {{ tGrid('base.grid.action.cancel') }}
        </BaseButton>

        <template v-if="dialog.mode === 'create'">
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="dialog.busy || Boolean(unavailableModelReason)"
            data-generation-submit="true"
            @click="handleCreateSubmit"
          >
            {{ tGen('base.grid.generation.createAndSample', { count: effectiveSampleLimit }) }}
          </BaseButton>
        </template>

        <template v-else-if="dialog.mode === 'configure'">
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="dialog.busy"
            data-generation-save="true"
            @click="handleSaveConfigure"
          >
            {{ tGen('base.grid.generation.saveSettings') }}
          </BaseButton>
        </template>

        <template v-else-if="dialog.mode === 'run'">
          <BaseButton
            variant="secondary"
            size="sm"
            :disabled="dialog.busy || Boolean(unavailableModelReason)"
            data-generation-run-sample="true"
            @click="handleRunSample"
          >
            {{ tGen('base.grid.generation.runSample', { count: effectiveSampleLimit }) }}
          </BaseButton>
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="dialog.busy || scopeEstimate.count === 0 || Boolean(unavailableModelReason)"
            data-generation-rollout-submit="true"
            @click="handleRunRollout"
          >
            {{
              scopeEstimate.exceedsBatchLimit
                ? tGen('base.grid.generation.startRolloutCapped', {
                    limit: GENERATION_SINGLE_BATCH_LIMIT,
                  })
                : tGen('base.grid.generation.startRollout', { count: scopeEstimate.count })
            }}
          </BaseButton>
        </template>
      </div>
    </template>
  </Modal>
</template>

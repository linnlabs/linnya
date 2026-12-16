<script setup lang="ts">
import {
  BaseButton,
  CustomCheckbox,
  CustomRadio,
  CustomTextInput,
  Modal,
  SegmentedTabs,
  TagChip,
} from '@linnya/renderer-ui';
import { SettingsIcon } from '@linnya/renderer-ui/icons';
import type { BaseGenerationScope, BaseGenerationSettings } from '@plugin/base/shared';
import { computed, ref, watch } from 'vue';
import {
  generationSourceRole,
  hasPerRowGenerationSource,
  isGenerationInputType,
} from '../../../../shared/features/generation/inputTypes';
import {
  generationKindFor,
  generationOutputTypes,
  isGenerationOutputType,
  type GenerationOutputType,
} from '../../../../shared/features/generation/outputTypes';
import type { GenerationColumnDraft } from '../definitions/generationTypes';
import {
  defaultGenerationTranslate,
  formatGenerationMessage,
  type GenerationMessageKey,
} from '../definitions/generationMessages';
import { formatGridMessage, type GridMessageKey, type GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import {
  GENERATION_SINGLE_BATCH_LIMIT,
  buildGenerationSettingsFromDraft,
  defaultImageShapeForKind,
  defaultSampleLimitForKind,
  estimateGenerationScopeRows,
  generationColumnNameCandidates,
  isValidPositiveImageSize,
  listInputEligibleColumns,
  listReferenceEligibleColumns,
  type GenerationImageShape,
  type GenerationImageShapeKind,
  type GenerationKind,
  type GenerationRolloutScopeKind,
} from '../functions/gridGeneration';
import {
  appendColumnSegment,
  countColumnReferences,
  extractReferencedColumnIds,
  formatGenerationFailureReason,
  hasPromptSegmentsContent,
  removeColumnSegments,
  restorePromptDraft,
  serializePromptSegmentsToSettings,
  type GenerationPromptSegment,
} from '../functions/gridGenerationPrompt';
import type { ActiveGenerationBatch, ActiveGenerationDialog } from '../orchestration/useGridGeneration';
import { useGridGenerationColumnName } from '../orchestration/useGridGenerationColumnName';
import { useGridGenerationReferenceFields } from '../orchestration/useGridGenerationReferenceFields';
import BaseGridGenerationImageFields from './BaseGridGenerationImageFields.vue';
import BaseGridGenerationPromptEditor from './BaseGridGenerationPromptEditor.vue';
import BaseGridGenerationRolloutPanel from './BaseGridGenerationRolloutPanel.vue';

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
  submitCreateAndSample: [payload: GenerationColumnDraft];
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

const outputType = ref<GenerationOutputType>('text');
const kind = computed(() => generationKindFor(outputType.value));
const columnName = ref('');
const nameTouched = ref(false);
const inputColumnIds = ref<string[]>([]);
const promptSegments = ref<readonly GenerationPromptSegment[]>([]);
const promptEditorRef = ref<InstanceType<typeof BaseGridGenerationPromptEditor> | null>(null);
const imageShape = ref<GenerationImageShape | null>(null);
const imageCount = ref(1);
const referenceColumnId = ref('');
const referenceFieldId = ref('');
const sampleMode = ref<'default' | 'one'>('default');
const scopeKind = ref<GenerationRolloutScopeKind>('empty');
const validationError = ref<string | null>(null);

const modelImageShapeKind = computed<GenerationImageShapeKind | null>(
  () => props.table.generationAvailability?.image?.shape ?? null
);
const createSource = computed(() =>
  props.dialog?.mode === 'create' ? props.dialog.sourceColumn : null
);

watch(
  [
    () => props.dialog?.mode,
    () => props.dialog?.mode === 'create' ? props.dialog.sourceColumn.id : props.dialog?.column.id,
    () => props.dialog?.mode === 'create' ? props.dialog.initialKind : undefined,
  ],
  () => {
    // 进入新弹窗步骤才初始化草稿。提交状态和回执只更新提示及按钮状态。
    const dlg = props.dialog;
    validationError.value = null;
    if (!dlg) return;
    if (dlg.mode === 'create') {
      outputType.value = dlg.initialKind;
      nameTouched.value = false;
      columnName.value = '';
      // 图片列只能当参考图：从它建图片列时放进参考列，依据列留空，提示词由用户自己写。
      const fromImage = generationSourceRole(dlg.sourceColumn.type) === 'reference_image';
      inputColumnIds.value = fromImage ? [] : [dlg.sourceColumn.id];
      promptSegments.value = fromImage ? [] : [{ kind: 'column', columnId: dlg.sourceColumn.id }];
      imageShape.value = modelImageShapeKind.value
        ? defaultImageShapeForKind(modelImageShapeKind.value)
        : null;
      imageCount.value = 1;
      referenceColumnId.value = fromImage ? dlg.sourceColumn.id : '';
      referenceFieldId.value = '';
      sampleMode.value = 'default';
      return;
    }
    if (isGenerationOutputType(dlg.column.type)) outputType.value = dlg.column.type;
    if (dlg.mode === 'createdSample') {
      sampleMode.value = dlg.initialSampleLimit === 1 ? 'one' : 'default';
      return;
    }
    const existing = dlg.column.generation?.settings;
    if (existing) {
      const typeById = new Map(props.allColumns.map(col => [col.id, col.type] as const));
      const restored = restorePromptDraft(existing, id => {
        const type = typeById.get(id);
        return type !== undefined && isGenerationInputType(type);
      });
      inputColumnIds.value = [...restored.inputColumnIds];
      promptSegments.value = restored.segments;
      if (existing.kind === 'image') {
        // 保留已保存的尺寸形式，绝不在打开列设置时按当前模型静默改写。
        imageShape.value = { ...existing.shape };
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

watch(modelImageShapeKind, nextShapeKind => {
  // 仅在新建列时响应预检完成或模型切换；已保存列的设置由用户在不一致提示里显式决定。
  if (props.dialog?.mode !== 'create') return;
  if (!nextShapeKind) {
    imageShape.value = null;
    return;
  }
  if (!imageShape.value || imageShape.value.kind !== nextShapeKind) {
    imageShape.value = defaultImageShapeForKind(nextShapeKind);
  }
});

const { loading: nameLoading, error: nameError, pending: pendingName } = useGridGenerationColumnName(
  () => props.table,
  () => createSource.value && !nameTouched.value
    ? generationColumnNameCandidates(outputType.value, createSource.value.label, props.translate)
    : null,
  columnName
);

const kindTabs = computed(() =>
  generationOutputTypes.map(id => ({ id, label: tGrid(`base.grid.columnType.${id}`) }))
);
function selectOutputType(id: string) {
  if (isGenerationOutputType(id)) outputType.value = id;
}

const ownColumnId = computed(() =>
  props.dialog && props.dialog.mode !== 'create' ? props.dialog.column.id : undefined
);
const inputEligibleColumns = computed(() =>
  listInputEligibleColumns(props.allColumns, ownColumnId.value)
);
const referenceColumns = computed(() =>
  listReferenceEligibleColumns(props.allColumns, ownColumnId.value)
);
const referenceRelation = computed(() => {
  const mode = props.dialog?.mode;
  if (kind.value !== 'image' || (mode !== 'create' && mode !== 'configure')) return undefined;
  return referenceColumns.value.find(
    col => col.id === referenceColumnId.value && col.type === 'relation'
  );
});
const referenceFields = useGridGenerationReferenceFields(
  () => props.table,
  () => referenceRelation.value
);
const selectedReferenceFieldId = computed(() => {
  const result = referenceFields.value;
  if (!referenceRelation.value || result?.status !== 'ready') return '';
  if (result.fields.length === 1) return result.fields[0].id;
  return result.fields.some(field => field.id === referenceFieldId.value) ? referenceFieldId.value : '';
});
const referenceSelectionBlocked = computed(
  () => Boolean(referenceRelation.value && !selectedReferenceFieldId.value)
);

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
  if (dlg.mode === 'createdSample') {
    return tGen('base.grid.generation.createdSampleTitle', { column: dlg.column.label });
  }
  if (dlg.mode === 'run') {
    return tGen('base.grid.generation.runTitle', { column: dlg.column.label });
  }
  return tGen('base.grid.generation.configureTitle', { column: dlg.column.label });
});

const formattedDialogError = computed(() => {
  if (!props.dialog?.errorReason) return null;
  return formatGenerationFailureReason(props.dialog.errorReason, props.translate);
});

function toggleInputColumn(colId: string): void {
  const current = inputColumnIds.value;
  if (current.includes(colId)) {
    // 取消勾选依据列时同步移除提示词里的对应引用块，避免出现孤立引用。
    inputColumnIds.value = current.filter(id => id !== colId);
    promptSegments.value = removeColumnSegments(promptSegments.value, colId);
  } else {
    inputColumnIds.value = [...current, colId];
    if (countColumnReferences(promptSegments.value, colId) === 0) {
      promptSegments.value = appendColumnSegment(promptSegments.value, colId);
    }
  }
}

function insertColumnReference(colId: string): void {
  if (!inputColumnIds.value.includes(colId)) {
    inputColumnIds.value = [...inputColumnIds.value, colId];
  }
  if (promptEditorRef.value) {
    promptEditorRef.value.insertColumnRef(colId);
  } else {
    promptSegments.value = appendColumnSegment(promptSegments.value, colId);
  }
}

function handlePromptSegmentsUpdate(nextSegments: readonly GenerationPromptSegment[]): void {
  const prevReferenced = new Set(extractReferencedColumnIds(promptSegments.value));
  const nextReferenced = new Set(extractReferencedColumnIds(nextSegments));
  promptSegments.value = nextSegments;

  // 若用户在提示词中删掉了某列的最后一个引用块，同步取消该列勾选；若粘贴/插入了新引用则自动补勾。
  let nextInputs = inputColumnIds.value.filter(
    id => !(prevReferenced.has(id) && !nextReferenced.has(id))
  );
  for (const id of nextReferenced) {
    if (!nextInputs.includes(id)) nextInputs = [...nextInputs, id];
  }
  inputColumnIds.value = nextInputs;
}

function onNameInput(val: string): void {
  nameTouched.value = true;
  columnName.value = val;
}

function onReferenceColumnChange(columnId: string): void {
  if (columnId === referenceColumnId.value) return;
  referenceColumnId.value = columnId;
  referenceFieldId.value = '';
}

function buildValidatedSettings(): BaseGenerationSettings | null {
  validationError.value = null;
  if (referenceSelectionBlocked.value) return null;
  if (props.dialog?.mode === 'create' && !columnName.value.trim()) {
    validationError.value = tGen('base.grid.generation.validationEmptyName');
    return null;
  }
  const serialized = serializePromptSegmentsToSettings(
    promptSegments.value,
    inputColumnIds.value
  );
  const reference = kind.value === 'image' ? referenceColumnId.value : '';
  if (
    !hasPerRowGenerationSource({
      inputColumnIds: serialized.inputColumnIds,
      referenceColumnId: reference,
    })
  ) {
    validationError.value = tGen(
      kind.value === 'image'
        ? 'base.grid.generation.validationNoInputsOrReference'
        : 'base.grid.generation.validationNoInputs'
    );
    return null;
  }
  if (!hasPromptSegmentsContent(promptSegments.value) || !serialized.template) {
    validationError.value = tGen('base.grid.generation.validationEmptyPrompt');
    return null;
  }
  if (kind.value === 'image') {
    if (!imageShape.value) {
      validationError.value =
        unavailableModelReason.value ?? tGen('base.grid.generation.validationMissingImageShape');
      return null;
    }
    if (imageShape.value.kind === 'size' && !isValidPositiveImageSize(imageShape.value.size)) {
      validationError.value = tGen('base.grid.generation.validationInvalidImageSize');
      return null;
    }
  }
  return buildGenerationSettingsFromDraft({
    kind: kind.value,
    inputColumnIds: serialized.inputColumnIds,
    template: serialized.template,
    imageShape: imageShape.value,
    imageCount: imageCount.value,
    referenceColumnId: referenceColumnId.value,
    referenceFieldId: selectedReferenceFieldId.value,
  });
}

async function handleCreateSubmit(): Promise<void> {
  const { dialog } = props;
  while (pendingName.value) await pendingName.value;
  // 等名称期间用户可能已取消或换了来源列，这次点击不能再提交。
  if (props.dialog !== dialog) return;
  const settings = buildValidatedSettings();
  if (!settings) return;
  emit('submitCreateAndSample', {
    name: columnName.value.trim(),
    type: outputType.value,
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
  if (props.dialog?.mode !== 'run' && props.dialog?.mode !== 'createdSample') return;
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
    max-height="720px"
    @close="emit('close')"
  >
    <div class="base-grid-gen__dialog" :data-generation-dialog="dialog.mode">
      <!-- 建列 & 编辑设置共用字段 -->
      <template v-if="dialog.mode === 'create' || dialog.mode === 'configure'">
        <div v-if="dialog.mode === 'create'" class="base-grid-gen__field">
          <span class="base-grid-gen__label">{{ tGen('base.grid.generation.kindLabel') }}</span>
          <SegmentedTabs
            :model-value="outputType"
            :tabs="kindTabs"
            :aria-label="tGen('base.grid.generation.kindLabel')"
            data-generation-kind-tabs="true"
            @update:model-value="selectOutputType"
          />
        </div>

        <label v-if="dialog.mode === 'create'" class="base-grid-gen__field">
          <span class="base-grid-gen__label">{{ tGen('base.grid.generation.columnNameLabel') }}</span>
          <CustomTextInput
            control-class="base-table-text-control"
            :model-value="columnName"
            :placeholder="tGen(nameLoading ? 'base.grid.generation.columnNameLoading' : 'base.grid.generation.columnNamePlaceholder')"
            :disabled="dialog.busy"
            data-generation-name-input="true"
            @update:model-value="onNameInput"
          />
          <span v-if="nameError" class="base-grid__dialog-error" role="alert">{{ nameError }}</span>
        </label>

        <!-- 缺少模型配置时显示后端原因，由宿主打开模型设置。 -->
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
            <span class="base-grid-gen__token-hint">
              {{ tGen('base.grid.generation.promptInsertHint') }}
            </span>
            <TagChip
              v-for="colId in inputColumnIds"
              :key="colId"
              :label="allColumns.find(c => c.id === colId)?.label ?? colId"
              clickable
              :data-generation-insert-col="colId"
              @click="insertColumnReference(colId)"
            />
          </div>
        </div>

        <div class="base-grid-gen__field">
          <span class="base-grid-gen__label">{{ tGen('base.grid.generation.promptLabel') }}</span>
          <BaseGridGenerationPromptEditor
            ref="promptEditorRef"
            :segments="promptSegments"
            :columns="allColumns"
            :placeholder="tGen('base.grid.generation.promptPlaceholder')"
            :aria-label="tGen('base.grid.generation.promptLabel')"
            :disabled="dialog.busy"
            :translate="translate"
            @update:segments="handlePromptSegmentsUpdate"
          />
        </div>

        <BaseGridGenerationImageFields
          v-if="kind === 'image'"
          :shape="imageShape"
          :model-shape-kind="modelImageShapeKind"
          :unavailable-reason="unavailableModelReason"
          :image-count="imageCount"
          :reference-column-id="referenceColumnId"
          :reference-field-id="selectedReferenceFieldId"
          :reference-columns="referenceColumns"
          :reference-fields="referenceFields"
          :disabled="dialog.busy"
          :translate="translate"
          @update:shape="imageShape = $event"
          @update:image-count="imageCount = $event"
          @update:reference-column-id="onReferenceColumnChange"
          @update:reference-field-id="referenceFieldId = $event"
        />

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
              {{ tGen('base.grid.generation.sampleCount', { count: defaultSampleCount }) }}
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
          <p class="base-grid-gen__hint">{{ tGen('base.grid.generation.createdSampleHint') }}</p>
        </div>
      </template>

      <!-- 建列完成后，用户另行确认是否生成首批记录。 -->
      <template v-else-if="dialog.mode === 'createdSample'">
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
          <span class="base-grid-gen__label">
            {{ tGen('base.grid.generation.sampleSectionLabel') }}
          </span>
          <div class="base-grid-gen__radio-row">
            <CustomRadio
              :model-value="sampleMode"
              value="default"
              name="gen-created-sample-size"
              data-generation-sample-default="true"
              @update:model-value="sampleMode = $event"
            >
              {{ tGen('base.grid.generation.sampleCount', { count: defaultSampleCount }) }}
            </CustomRadio>
            <CustomRadio
              :model-value="sampleMode"
              value="one"
              name="gen-created-sample-size"
              data-generation-sample-one="true"
              @update:model-value="sampleMode = $event"
            >
              {{ tGen('base.grid.generation.sampleOne') }}
            </CustomRadio>
          </div>
          <p class="base-grid-gen__hint" data-generation-created-summary="true">
            {{ tGen('base.grid.generation.createdSampleHint') }}
          </p>
        </div>
      </template>

      <BaseGridGenerationRolloutPanel
        v-else-if="dialog.mode === 'run'"
        :kind="kind"
        :unavailable-model-reason="unavailableModelReason"
        :active-batch="activeBatch"
        :scope-kind="scopeKind"
        :selected-row-count="selectedRowIds.length"
        :stale-count="staleCount"
        :scope-estimate="scopeEstimate"
        :sample-mode="sampleMode"
        :default-sample-count="defaultSampleCount"
        :translate="translate"
        @update:scope-kind="scopeKind = $event"
        @update:sample-mode="sampleMode = $event"
        @open-model-settings="emit('openModelSettings', $event)"
      />

    </div>

    <template #footer>
      <p
        v-if="validationError || (formattedDialogError && dialog.errorReason !== unavailableModelReason)"
        class="base-grid__dialog-error base-grid-gen__submit-error"
        role="alert"
        :data-linnya-tooltip="formattedDialogError?.tooltip"
      >
        {{ validationError ?? formattedDialogError?.text }}
      </p>
      <div class="base-grid__dialog-footer">
        <BaseButton variant="secondary" size="sm" :disabled="dialog.busy" @click="emit('close')">
          {{
            dialog.mode === 'createdSample'
              ? tGen('base.grid.generation.sampleLater')
              : tGrid('base.grid.action.cancel')
          }}
        </BaseButton>

        <template v-if="dialog.mode === 'create'">
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="
              dialog.busy ||
              nameLoading ||
              Boolean(unavailableModelReason) ||
              (kind === 'image' && !imageShape) ||
              referenceSelectionBlocked
            "
            data-generation-submit="true"
            @click="handleCreateSubmit"
          >
            {{ tGen('base.grid.generation.createColumn') }}
          </BaseButton>
        </template>

        <template v-else-if="dialog.mode === 'createdSample'">
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="dialog.busy || Boolean(unavailableModelReason)"
            data-generation-start-sample="true"
            @click="handleRunSample"
          >
            {{ tGen('base.grid.generation.startSample') }}
          </BaseButton>
        </template>

        <template v-else-if="dialog.mode === 'configure'">
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="dialog.busy || referenceSelectionBlocked"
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
            :disabled="
              dialog.busy || Boolean(unavailableModelReason) || Boolean(activeBatch?.stats.isStopping)
            "
            data-generation-run-sample="true"
            @click="handleRunSample"
          >
            {{ tGen('base.grid.generation.startSample') }}
          </BaseButton>
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="
              dialog.busy ||
              scopeEstimate.count === 0 ||
              Boolean(unavailableModelReason) ||
              Boolean(activeBatch?.stats.isStopping)
            "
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

<script setup lang="ts">
import {
  BaseButton,
  CustomSelect,
  CustomTextInput,
  Modal,
  OptionGroup,
  Switch,
  type CustomSelectOption,
  type OptionGroupItem,
} from '@linnya/renderer-ui';
import {
  BASE_AFFIX_MAX_LENGTH,
  BASE_CHOICE_DISPLAYS,
  BASE_DECIMAL_PLACE_CHOICES,
  BASE_DECIMAL_PLACES_RANGE,
  isSystemColumn,
  supportsUniqueValues,
  type BaseChoiceDisplay,
  type BaseColumnFormat,
  type BaseTaskColumnType,
} from '@plugin/base/shared';
import { computed, onMounted, ref } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import {
  findRemovedExistingOptions,
  formatPreviewSampleValue,
  isChoiceDisplayColumnType,
  isOptionEditableColumnType,
  listChangeableColumnTypeGroups,
  type GridDraftOptionCategory,
  type GridOptionColor,
} from '../functions/gridColumnMenu';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  columnKindOf,
  columnKindTarget,
  isTaskColumnType,
  listTaskColumnChoices,
  previewMatchesKind,
  taskColumnDescription,
  taskColumnHolders,
  taskColumnLabel,
  type GridColumnKind,
} from '../functions/taskColumns';
import { systemColumnHintKey } from '../functions/systemColumns';
import { isDisplaySettingsColumnType } from '../functions/columnFormat';
import { formatNumberWithColumnFormat } from '../functions/numberFormat';
import { currentUiLocale } from '../../../shared/functions/uiLocale';
import {
  formatColumnFormatMessage,
  type ColumnFormatMessageKey,
} from '../definitions/columnFormatMessages';
import { relationTargetLabel } from '../functions/relationTarget';
import { columnIngestSourceName } from '../functions/columnIngestSource';
import { ratingMaxOf } from '../../../../shared/features/displayColumns/displayValues';
import type { GridActiveColumnDialog } from '../orchestration/useGridColumnEditDialog';
import BaseGridColumnTypeSelect from './BaseGridColumnTypeSelect.vue';
import BaseGridDisplayTypeSettings from './BaseGridDisplayTypeSettings.vue';
import BaseGridOptionListEditor from './BaseGridOptionListEditor.vue';
import BaseGridRelationTargetSelect from './BaseGridRelationTargetSelect.vue';

type EditDialogState = Extract<GridActiveColumnDialog, { readonly kind: 'edit' }>;

export interface EditColumnDraftPatch {
  readonly draftName?: string;
  readonly choiceDisplay?: BaseChoiceDisplay;
  readonly multiline?: boolean;
  readonly decimalPlaces?: number | null;
  readonly useGrouping?: boolean;
  readonly abbreviate?: boolean;
  readonly prefix?: string;
  readonly suffix?: string;
  readonly typeSettings?: BaseColumnFormat;
  readonly agentEditable?: boolean;
  readonly sourceLocked?: boolean;
  readonly unique?: boolean;
}

const props = withDefaults(
  defineProps<{
    dialog: EditDialogState;
    /** 本表全部列（含隐藏列），改类型时据此标出已有的任务列。 */
    allColumns: readonly BaseGridColumn[];
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  close: [];
  'update:draft': [patch: EditColumnDraftPatch];
  selectTargetType: [kind: GridColumnKind];
  selectRelationTarget: [value: string];
  refreshTypePreview: [];
  addOption: [];
  removeOption: [key: string];
  updateOption: [
    key: string,
    patch: Partial<{
      readonly name: string;
      readonly category: GridDraftOptionCategory | '';
      readonly color: GridOptionColor | '';
    }>,
  ];
  moveOption: [index: number, delta: -1 | 1];
  submit: [allowSimilar: boolean];
  locateDuplicate: [rowId: string];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

/** 重复值所在行的称呼；标题列为空或该行已不在表里时用“未命名记录”。 */
function duplicateRowTitle(rowId: string): string {
  return props.dialog.uniqueDuplicateTitles?.get(rowId) ?? tGrid('base.grid.edit.untitledRecord');
}

function tFormat(key: ColumnFormatMessageKey): string {
  return formatColumnFormatMessage(props.translate, key);
}

const currentKind = computed(() => columnKindOf(props.dialog.column));
const isChangingType = computed(() => props.dialog.targetKind !== currentKind.value);
/** 任务列的种类：改类型时看目标，否则看当前列。 */
const taskKind = computed<BaseTaskColumnType | null>(() =>
  isTaskColumnType(props.dialog.targetKind) ? props.dialog.targetKind : null
);
const taskChoices = computed(() =>
  listTaskColumnChoices(
    props.translate,
    taskColumnHolders(props.allColumns, props.dialog.column.id),
    'change'
  )
);
/** 改成同一存储的任务列（如单选改优先级、人员改负责人）时，说明已有内容不变。 */
const convertKeepsText = computed(() => {
  const kind = taskKind.value;
  if (!isChangingType.value || !kind) return '';
  return columnKindTarget(kind).type === props.dialog.column.type
    ? tGrid('base.grid.taskColumn.convertKeeps', { type: taskColumnLabel(props.translate, kind) })
    : '';
});
const showNoStatusHint = computed(
  () =>
    taskKind.value !== null &&
    taskKind.value !== 'task_status' &&
    !taskColumnHolders(props.allColumns, props.dialog.column.id).has('task_status')
);
const isAcceptance = computed(() => !isChangingType.value && props.dialog.column.taskRole === 'acceptance');
const isTaskStatus = computed(() => !isChangingType.value && props.dialog.column.taskRole === 'status');
const isNumberColumn = computed(
  () => !isChangingType.value && props.dialog.column.type === 'number'
);
const isTextColumn = computed(() => !isChangingType.value && props.dialog.column.type === 'text');
const displaySettingsType = computed(() => {
  const type = props.dialog.column.type;
  return !isChangingType.value && isDisplaySettingsColumnType(type) ? type : null;
});
/** 关联列关联到哪张表：只读，改目标表不在这一轮（会改数据含义）。 */
/** 评分上限调低时的超限提示，只在草稿里的上限就是数过的那个时出现。 */
const ratingCapWarning = computed(() => {
  const cap = props.dialog.ratingCap;
  if (!cap || isChangingType.value || ratingMaxOf(props.dialog.typeSettings) !== cap.ratingMax) return '';
  return formatColumnFormatMessage(props.translate, 'base.grid.column.format.ratingCapWarning', {
    count: cap.overCount,
    max: cap.ratingMax,
  });
});

const relationTargetText = computed(() => {
  const target = props.dialog.relationTarget;
  return target && !isChangingType.value ? relationTargetLabel(target, props.translate) : '';
});

const showChoiceDisplay = computed(
  () => !isChangingType.value && isChoiceDisplayColumnType(props.dialog.column.type)
);
const choiceOptionsColumnType = computed<'select' | 'multi_select' | 'status' | null>(() => {
  if (isChangingType.value) return null;
  return isOptionEditableColumnType(props.dialog.column.type) ? props.dialog.column.type : null;
});

// 列权限只在不改类型时显示（改类型这一次只提交类型与名称）；AI 生成列本来就不能由 Agent 直接写。
const showAgentAccess = computed(() => !isChangingType.value && !props.dialog.column.generation);
const ingestSource = computed(() =>
  showAgentAccess.value ? (props.dialog.column.ingestSource ?? null) : null
);
const ingestSourceName = computed(() =>
  ingestSource.value ? columnIngestSourceName(ingestSource.value) : ''
);
// 验收列的结论只由人填写，这个开关固定关闭。
const accessLockedByAcceptance = computed(() => props.dialog.column.agentLock === 'acceptance');
/**
 * 任务状态列关掉编辑权限后，Agent 仍会经领取、交付、退回等任务操作更新它（定下来的行为），
 * 所以单独说明，不能沿用“不可修改此列”的原句。
 */
const agentAccessHintKey = computed(() => {
  if (accessLockedByAcceptance.value) return 'base.grid.column.access.acceptanceHint';
  if (isTaskStatus.value) return 'base.grid.column.access.taskStatusHint';
  if (ingestSource.value) return 'base.grid.column.access.sourceAgentEditableHint';
  return 'base.grid.column.access.agentEditableHint';
});
const showUnique = computed(
  () => showAgentAccess.value && supportsUniqueValues(props.dialog.column.type)
);

const modalWidth = computed(() => (choiceOptionsColumnType.value ? '580px' : '460px'));

const systemHintKey = computed(() => systemColumnHintKey(props.dialog.column.type));

const typeGroups = computed(() =>
  listChangeableColumnTypeGroups(props.dialog.column.type, props.translate)
);

const decimalOptions = computed<readonly CustomSelectOption<string>[]>(() => [
  { value: 'auto', text: tGrid('base.grid.column.format.decimalAuto') },
  ...BASE_DECIMAL_PLACE_CHOICES.map(n => ({ value: String(n), text: String(n) })),
]);

const selectedDecimalValue = computed<string>(() =>
  props.dialog.decimalPlaces === null ? 'auto' : String(props.dialog.decimalPlaces)
);

type TextMode = 'single' | 'multi';

const textModeOptions = computed<readonly OptionGroupItem<TextMode>[]>(() => [
  { value: 'single', label: tGrid('base.grid.column.format.textSingleLine') },
  { value: 'multi', label: tGrid('base.grid.column.format.textMultiLine') },
]);

const selectedTextMode = computed<TextMode>(() => (props.dialog.multiline ? 'multi' : 'single'));

const choiceDisplayOptions = computed<readonly OptionGroupItem<BaseChoiceDisplay>[]>(() =>
  BASE_CHOICE_DISPLAYS.map(value => ({
    value,
    label: tFormat(`base.grid.format.choiceDisplay.${value}`),
  }))
);

const numberPreviewText = computed(() =>
  formatNumberWithColumnFormat(12345.678, {
    settings: {
      ...(props.dialog.decimalPlaces !== null
        ? { decimalPlaces: props.dialog.decimalPlaces }
        : {}),
      useGrouping: props.dialog.useGrouping,
      ...(props.dialog.abbreviate ? { abbreviate: true } : {}),
      ...(props.dialog.prefix ? { prefix: props.dialog.prefix } : {}),
      ...(props.dialog.suffix ? { suffix: props.dialog.suffix } : {}),
    },
  }, { locale: currentUiLocale() })
);

const removedExistingOptionNames = computed<readonly string[]>(() =>
  findRemovedExistingOptions(props.dialog.column.options, props.dialog.drafts).map(opt => opt.name)
);

const changeTypeSummaryText = computed(() => {
  if (!props.dialog.preview) return '';
  if (props.dialog.preview.cleared > 0) {
    return tGrid('base.grid.column.changeTypeSummary', {
      affected: props.dialog.preview.affected,
      cleared: props.dialog.preview.cleared,
    });
  }
  return tGrid('base.grid.column.changeTypeNoLoss', {
    affected: props.dialog.preview.affected,
  });
});

const canSave = computed(() => {
  if (props.dialog.busy || props.dialog.previewLoading) return false;
  if (!props.dialog.draftName.trim()) return false;
  if (isChangingType.value) {
    // 改成关联时与新建关系列一样，必须选一张表或不限目标。
    if (props.dialog.relationChoice?.value === '') return false;
    return (
      props.dialog.preview !== null && previewMatchesKind(props.dialog.preview, props.dialog.targetKind)
    );
  }
  return true;
});

function handleDecimalChange(raw: string): void {
  if (raw === 'auto') {
    emit('update:draft', { decimalPlaces: null });
    return;
  }
  const parsed = Number.parseInt(raw, 10);
  if (Number.isInteger(parsed) && parsed >= BASE_DECIMAL_PLACES_RANGE.min && parsed <= BASE_DECIMAL_PLACES_RANGE.max) {
    emit('update:draft', { decimalPlaces: parsed });
  }
}

const bodyRef = ref<HTMLElement | null>(null);

// 从菜单的“更多格式…”“编辑选项…”进来时，直接把那一节滚进视野并聚焦它的第一个控件，
// 不用人再往下找。弹窗自己先把焦点放进容器（子组件先挂载），这里随后再移到那一节。
onMounted(() => {
  const section = props.dialog.focusSection;
  if (!section) return;
  const target = bodyRef.value?.querySelector<HTMLElement>(`[data-edit-section="${section}"]`);
  if (!target) return;
  target.scrollIntoView({ block: 'nearest' });
  target
    .querySelector<HTMLElement>('input, button, textarea, [tabindex]:not([tabindex="-1"])')
    ?.focus({ preventScroll: true });
});

function onNameKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.isComposing) return;
  event.preventDefault();
  if (canSave.value) {
    emit('submit', props.dialog.allowSimilarPrompt);
  }
}
</script>

<template>
  <Modal
    :is-visible="true"
    :title="tGrid('base.grid.column.editTitle', { column: dialog.column.label })"
    :width="modalWidth"
    @close="emit('close')"
  >
    <div ref="bodyRef" class="base-grid__dialog-body" data-column-dialog="edit">
      <label class="base-grid__dialog-field">
        <span class="base-grid__dialog-field-label">
          {{ tGrid('base.grid.column.createNameLabel') }}
        </span>
        <CustomTextInput
          control-class="base-table-text-control"
          :model-value="dialog.draftName"
          :placeholder="tGrid('base.grid.column.renamePlaceholder')"
          :disabled="dialog.busy"
          data-edit-col-name="true"
          @update:model-value="val => emit('update:draft', { draftName: val })"
          @keydown="onNameKeydown"
        />
      </label>

      <label class="base-grid__dialog-field">
        <span class="base-grid__dialog-field-label">
          {{ tGrid('base.grid.column.createTypeLabel') }}
        </span>
        <BaseGridColumnTypeSelect
          :model-value="dialog.targetKind"
          :groups="typeGroups"
          :task-choices="taskChoices"
          :task-group-label="tGrid('base.grid.taskColumn.group')"
          :label="tGrid('base.grid.column.createTypeLabel')"
          :search-placeholder="tGrid('base.grid.column.typeSearchPlaceholder')"
          :disabled="dialog.busy || isSystemColumn(dialog.column.type)"
          data-edit-col-type="true"
          @update:model-value="emit('selectTargetType', $event)"
        />
      </label>

      <p v-if="taskKind" class="base-grid__dialog-hint" data-edit-col-task-desc="true">
        {{ isAcceptance ? tGrid('base.grid.taskColumn.acceptanceHint') : taskColumnDescription(translate, taskKind) }}
      </p>
      <p v-if="systemHintKey" class="base-grid__dialog-hint" data-edit-col-system-hint="true">
        {{ tGrid(systemHintKey) }}
      </p>
      <p v-if="convertKeepsText" class="base-grid__dialog-hint" data-edit-col-convert-keeps="true">
        {{ convertKeepsText }}
      </p>
      <p v-if="showNoStatusHint" class="base-grid__dialog-hint" data-edit-col-no-status="true">
        {{ tGrid('base.grid.taskColumn.noStatus') }}
      </p>

      <template v-if="isChangingType">
        <label
          v-if="dialog.relationChoice"
          class="base-grid__dialog-field"
          data-edit-col-target="true"
        >
          <span class="base-grid__dialog-field-label">
            {{ tGrid('base.grid.column.createTargetTableLabel') }}
          </span>
          <BaseGridRelationTargetSelect
            :model-value="dialog.relationChoice.value"
            :tables="dialog.relationChoice.tables ?? []"
            :disabled="dialog.busy || dialog.relationChoice.tables === null"
            :translate="translate"
            @update:model-value="emit('selectRelationTarget', $event)"
          />
        </label>

        <p
          v-if="dialog.previewStale"
          class="base-grid__dialog-warning"
          role="status"
          data-preview-stale="true"
        >
          {{ tGrid('base.grid.column.changeTypeStale') }}
        </p>

        <p v-if="dialog.previewLoading" class="base-grid__dialog-hint" role="status">
          {{ tGrid('base.grid.column.changeTypePreviewLoading') }}
        </p>

        <div
          v-else-if="dialog.preview"
          class="base-grid__type-preview"
          data-type-preview="true"
          :data-affected="dialog.preview.affected"
          :data-cleared="dialog.preview.cleared"
        >
          <p class="base-grid__type-preview-summary">
            {{ changeTypeSummaryText }}
          </p>
          <div v-if="dialog.preview.samples.length > 0" class="base-grid__type-preview-samples">
            <div class="base-grid__type-preview-samples-title">
              {{ tGrid('base.grid.column.changeTypeSamplesTitle') }}
            </div>
            <ul class="base-grid__type-preview-list">
              <li
                v-for="(sample, idx) in dialog.preview.samples"
                :key="`${sample.object.id}:${idx}`"
                class="base-grid__type-preview-item"
              >
                <span class="base-grid__type-preview-from">
                  {{ formatPreviewSampleValue(sample.from, translate) }}
                </span>
                <span class="base-grid__type-preview-arrow" aria-hidden="true">→</span>
                <span
                  class="base-grid__type-preview-to"
                  :class="{ 'base-grid__type-preview-to--cleared': sample.to === null }"
                >
                  {{
                    sample.to === null
                      ? tGrid('base.grid.column.changeTypeSampleCleared')
                      : formatPreviewSampleValue(sample.to, translate)
                  }}
                </span>
              </li>
            </ul>
          </div>
        </div>
      </template>

      <template v-else>
        <template v-if="isNumberColumn">
          <label class="base-grid__dialog-field" data-edit-section="format">
            <span class="base-grid__dialog-field-label">
              {{ tGrid('base.grid.column.format.decimalLabel') }}
            </span>
            <CustomSelect
              :model-value="selectedDecimalValue"
              :options="decimalOptions"
              :disabled="dialog.busy"
              use-portal-to-body
              data-format-decimals="true"
              @update:model-value="val => handleDecimalChange(String(val))"
            />
          </label>

          <div class="base-grid__format-switch-row">
            <span class="base-grid__dialog-field-label">
              {{ tGrid('base.grid.column.format.groupingLabel') }}
            </span>
            <Switch
              :model-value="dialog.useGrouping"
              :disabled="dialog.busy"
              :ariaLabel="tGrid('base.grid.column.format.groupingLabel')"
              data-format-grouping="true"
              @update:model-value="val => emit('update:draft', { useGrouping: val })"
            />
          </div>

          <div class="base-grid__format-switch-row">
            <span class="base-grid__dialog-field-label">
              {{ tFormat('base.grid.column.format.abbreviateLabel') }}
            </span>
            <Switch
              :model-value="dialog.abbreviate"
              :disabled="dialog.busy"
              :ariaLabel="tFormat('base.grid.column.format.abbreviateLabel')"
              data-format-abbreviate="true"
              @update:model-value="val => emit('update:draft', { abbreviate: val })"
            />
          </div>

          <div class="base-grid__format-affix-grid">
            <label class="base-grid__dialog-field">
              <span class="base-grid__dialog-field-label">
                {{ tGrid('base.grid.column.format.prefixLabel') }}
              </span>
              <CustomTextInput
                control-class="base-table-text-control"
                :model-value="dialog.prefix"
                :placeholder="tGrid('base.grid.column.format.prefixPlaceholder')"
                :maxlength="BASE_AFFIX_MAX_LENGTH"
                :disabled="dialog.busy"
                data-format-prefix="true"
                @update:model-value="val => emit('update:draft', { prefix: val })"
              />
            </label>
            <label class="base-grid__dialog-field">
              <span class="base-grid__dialog-field-label">
                {{ tGrid('base.grid.column.format.suffixLabel') }}
              </span>
              <CustomTextInput
                control-class="base-table-text-control"
                :model-value="dialog.suffix"
                :placeholder="tGrid('base.grid.column.format.suffixPlaceholder')"
                :maxlength="BASE_AFFIX_MAX_LENGTH"
                :disabled="dialog.busy"
                data-format-suffix="true"
                @update:model-value="val => emit('update:draft', { suffix: val })"
              />
            </label>
          </div>

          <div class="base-grid__format-preview" data-format-preview="true">
            <span class="base-grid__format-preview-label">
              {{ tGrid('base.grid.column.format.previewLabel') }}
            </span>
            <span class="base-grid__format-preview-value">{{ numberPreviewText }}</span>
          </div>
        </template>

        <template v-else-if="isTextColumn">
          <div class="base-grid__dialog-field">
            <span class="base-grid__dialog-field-label">
              {{ tGrid('base.grid.column.format.textLinesLabel') }}
            </span>
            <OptionGroup
              :model-value="selectedTextMode"
              :options="textModeOptions"
              :label="tGrid('base.grid.column.format.textLinesLabel')"
              data-format-text-mode="true"
              @update:model-value="mode => emit('update:draft', { multiline: mode === 'multi' })"
            />
          </div>
          <p class="base-grid__dialog-hint">
            {{ tGrid('base.grid.column.format.textLinesHint') }}
          </p>
        </template>

        <p
          v-if="ratingCapWarning"
          class="base-grid__dialog-warning"
          role="status"
          data-rating-cap-warning="true"
          :data-over-count="dialog.ratingCap?.overCount"
        >
          {{ ratingCapWarning }}
        </p>

        <BaseGridDisplayTypeSettings
          v-if="displaySettingsType"
          data-edit-section="format"
          :type="displaySettingsType"
          :settings="dialog.typeSettings"
          :disabled="dialog.busy"
          :translate="translate"
          @update:settings="val => emit('update:draft', { typeSettings: val })"
        />

        <div
          v-if="relationTargetText"
          class="base-grid__dialog-field"
          data-edit-relation-target="true"
        >
          <p class="base-grid__dialog-hint">{{ relationTargetText }}</p>
        </div>

        <div v-if="showChoiceDisplay" class="base-grid__dialog-field">
          <span class="base-grid__dialog-field-label">
            {{ tFormat('base.grid.column.format.choiceDisplayLabel') }}
          </span>
          <OptionGroup
            :model-value="dialog.choiceDisplay"
            :options="choiceDisplayOptions"
            :label="tFormat('base.grid.column.format.choiceDisplayLabel')"
            data-edit-col-choice-display="true"
            @update:model-value="choiceDisplay => emit('update:draft', { choiceDisplay })"
          />
        </div>

        <div
          v-if="choiceOptionsColumnType"
          class="base-grid__dialog-field"
          data-edit-section="options"
        >
          <span class="base-grid__dialog-field-label">
            {{ tGrid('base.grid.column.createOptionsLabel') }}
          </span>
          <BaseGridOptionListEditor
            :column-type="choiceOptionsColumnType"
            :drafts="dialog.drafts"
            :busy="dialog.busy"
            :removed-existing-names="removedExistingOptionNames"
            :with-triage="isTaskStatus"
            :fixed-set="isAcceptance"
            :translate="translate"
            @add-option="emit('addOption')"
            @remove-option="emit('removeOption', $event)"
            @update-option="(key, patch) => emit('updateOption', key, patch)"
            @move-option="(index, delta) => emit('moveOption', index, delta)"
          />
        </div>
      </template>

      <div
        v-if="showAgentAccess"
        class="base-grid__dialog-section"
        data-edit-section="access"
      >
        <div class="base-grid__format-switch-row">
          <span class="base-grid__dialog-field-label">
            {{ tGrid('base.grid.column.access.agentEditableLabel') }}
          </span>
          <Switch
            :model-value="dialog.agentEditable"
            :disabled="dialog.busy || accessLockedByAcceptance"
            :ariaLabel="tGrid('base.grid.column.access.agentEditableLabel')"
            data-edit-col-agent-editable="true"
            @update:model-value="val => emit('update:draft', { agentEditable: val })"
          />
        </div>
        <p class="base-grid__dialog-hint">
          {{ tGrid(agentAccessHintKey) }}
        </p>
        <template v-if="ingestSource">
          <div class="base-grid__format-switch-row" data-edit-col-source-info="true">
            <span class="base-grid__dialog-field-label">
              {{ tGrid('base.grid.column.source.label') }}
            </span>
            <span class="base-grid__dialog-hint">{{ ingestSourceName }}</span>
          </div>
          <div class="base-grid__format-switch-row">
            <span class="base-grid__dialog-field-label">
              {{ tGrid('base.grid.column.source.lockLabel') }}
            </span>
            <Switch
              :model-value="dialog.sourceLocked ?? false"
              :disabled="dialog.busy"
              :ariaLabel="tGrid('base.grid.column.source.lockLabel')"
              data-edit-col-source-lock="true"
              @update:model-value="val => emit('update:draft', { sourceLocked: val })"
            />
          </div>
          <p class="base-grid__dialog-hint">
            {{ tGrid('base.grid.column.source.lockHint', { source: ingestSourceName }) }}
          </p>
        </template>
        <template v-if="showUnique">
          <div class="base-grid__format-switch-row">
            <span class="base-grid__dialog-field-label">
              {{ tGrid('base.grid.column.unique.label') }}
            </span>
            <Switch
              :model-value="dialog.unique"
              :disabled="dialog.busy"
              :ariaLabel="tGrid('base.grid.column.unique.label')"
              data-edit-col-unique="true"
              @update:model-value="val => emit('update:draft', { unique: val })"
            />
          </div>
          <p class="base-grid__dialog-hint">{{ tGrid('base.grid.column.unique.hint') }}</p>
        </template>
      </div>

      <p
        v-if="dialog.error && !dialog.previewStale"
        class="base-grid__dialog-error"
        role="alert"
      >
        {{ dialog.error }}
      </p>
      <ul
        v-if="dialog.uniqueDuplicates && dialog.uniqueDuplicates.samples.length > 0"
        class="base-grid__type-preview-list"
        data-unique-duplicates="true"
      >
        <li
          v-for="sample in dialog.uniqueDuplicates.samples"
          :key="sample.rowId"
          class="base-grid__type-preview-item"
        >
          <span class="base-grid__unique-duplicate-text">
            <span class="base-grid__unique-duplicate-value">{{ sample.value }}</span>
            <span
              v-if="dialog.uniqueDuplicateTitles"
              class="base-grid__unique-duplicate-rows"
              data-unique-duplicate-pair="true"
            >
              {{
                tGrid('base.grid.column.unique.duplicatePair', {
                  row: duplicateRowTitle(sample.rowId),
                  other: duplicateRowTitle(sample.conflictId),
                })
              }}
            </span>
          </span>
          <BaseButton
            variant="plain"
            tone="accent"
            size="sm"
            :data-unique-duplicate-row="sample.rowId"
            @click="emit('locateDuplicate', sample.rowId)"
          >
            {{ tGrid('base.grid.column.unique.locateRow') }}
          </BaseButton>
        </li>
      </ul>
    </div>

    <template #footer>
      <div class="base-grid__dialog-footer">
        <BaseButton variant="secondary" size="sm" :disabled="dialog.busy" @click="emit('close')">
          {{ tGrid('base.grid.action.cancel') }}
        </BaseButton>
        <BaseButton
          v-if="isChangingType"
          variant="ghost"
          size="sm"
          :disabled="dialog.busy || dialog.previewLoading"
          @click="emit('refreshTypePreview')"
        >
          {{ tGrid('base.grid.column.changeTypeRefreshPreview') }}
        </BaseButton>
        <BaseButton
          variant="primary"
          size="sm"
          :disabled="!canSave"
          data-edit-col-save="true"
          @click="emit('submit', dialog.allowSimilarPrompt)"
        >
          {{
            tGrid(
              dialog.allowSimilarPrompt
                ? 'base.grid.column.renameConfirmSimilar'
                : 'base.grid.column.editSave'
            )
          }}
        </BaseButton>
      </div>
    </template>
  </Modal>
</template>

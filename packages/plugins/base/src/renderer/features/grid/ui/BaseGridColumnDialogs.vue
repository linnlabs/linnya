<script setup lang="ts">
import {
  AlertDialog,
  BaseButton,
  CustomSelect,
  CustomTextInput,
  IconButton,
  Modal,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { AddIcon, ChevronIcon, DeleteIcon } from '@linnya/renderer-ui/icons';
import type { BaseColumnTypeId } from '@plugin/base/shared';
import { computed } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import {
  formatPreviewSampleValue,
  listColumnTypeSelectOptions,
  listOptionCategorySelectOptions,
  listOptionColorSelectOptions,
  type GridOptionCategory,
  type GridOptionColor,
} from '../functions/gridColumnMenu';
import type { GridActiveColumnDialog } from '../orchestration/useGridColumnMenu';

const props = withDefaults(
  defineProps<{
    dialog: GridActiveColumnDialog | null;
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  close: [];
  'update:renameDraft': [value: string];
  submitRename: [allowSimilar: boolean];
  submitRemove: [];
  addOption: [];
  removeOption: [key: string];
  updateOption: [
    key: string,
    patch: Partial<{
      readonly name: string;
      readonly category: GridOptionCategory | '';
      readonly color: GridOptionColor | '';
    }>,
  ];
  moveOption: [index: number, delta: -1 | 1];
  submitOptions: [];
  selectTargetType: [type: BaseColumnTypeId];
  refreshTypePreview: [];
  confirmTypeChange: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const typeSelectOptions = computed<readonly CustomSelectOption<BaseColumnTypeId>[]>(() =>
  listColumnTypeSelectOptions(props.translate).map(item => ({
    value: item.value,
    text: item.text,
  }))
);

const categorySelectOptions = computed<readonly CustomSelectOption<GridOptionCategory | ''>[]>(() =>
  listOptionCategorySelectOptions(props.translate).map(item => ({
    value: item.value,
    text: item.text,
  }))
);

const colorSelectOptions = computed<readonly CustomSelectOption<GridOptionColor | ''>[]>(() =>
  listOptionColorSelectOptions(props.translate).map(item => ({
    value: item.value,
    text: item.text,
  }))
);

const changeTypeSummaryText = computed(() => {
  const dlg = props.dialog;
  if (!dlg || dlg.kind !== 'changeType' || !dlg.preview) return '';
  if (dlg.preview.cleared > 0) {
    return tGrid('base.grid.column.changeTypeSummary', {
      affected: dlg.preview.affected,
      cleared: dlg.preview.cleared,
    });
  }
  return tGrid('base.grid.column.changeTypeNoLoss', {
    affected: dlg.preview.affected,
  });
});

const canConfirmTypeChange = computed(() => {
  const dlg = props.dialog;
  if (!dlg || dlg.kind !== 'changeType') return false;
  return (
    !dlg.busy &&
    !dlg.previewLoading &&
    dlg.targetType !== dlg.column.type &&
    dlg.preview !== null &&
    dlg.preview.type === dlg.targetType
  );
});

function onRenameKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  const dlg = props.dialog;
  if (dlg?.kind === 'rename') {
    emit('submitRename', dlg.allowSimilarPrompt);
  }
}
</script>

<template>
  <!-- 重命名列 -->
  <Modal
    v-if="dialog?.kind === 'rename'"
    :is-visible="true"
    :title="tGrid('base.grid.column.renameTitle')"
    width="400px"
    @close="emit('close')"
  >
    <div v-if="dialog?.kind === 'rename'" class="base-grid__dialog-body" data-column-dialog="rename">
      <CustomTextInput
        :model-value="dialog.draftName"
        :placeholder="tGrid('base.grid.column.renamePlaceholder')"
        :disabled="dialog.busy"
        data-rename-input="true"
        @update:model-value="emit('update:renameDraft', $event)"
        @keydown="onRenameKeydown"
      />
      <p v-if="dialog.error" class="base-grid__dialog-error" role="alert">
        {{ dialog.error }}
      </p>
    </div>
    <template #footer>
      <div v-if="dialog?.kind === 'rename'" class="base-grid__dialog-footer">
        <BaseButton variant="secondary" size="sm" :disabled="dialog.busy" @click="emit('close')">
          {{ tGrid('base.grid.action.cancel') }}
        </BaseButton>
        <BaseButton
          v-if="dialog.allowSimilarPrompt"
          variant="primary"
          size="sm"
          :disabled="dialog.busy"
          data-rename-confirm-similar="true"
          @click="emit('submitRename', true)"
        >
          {{ tGrid('base.grid.column.renameConfirmSimilar') }}
        </BaseButton>
        <BaseButton
          v-else
          variant="primary"
          size="sm"
          :disabled="dialog.busy"
          data-rename-confirm="true"
          @click="emit('submitRename', false)"
        >
          {{ tGrid('base.grid.action.confirm') }}
        </BaseButton>
      </div>
    </template>
  </Modal>

  <!-- 删除列确认 -->
  <AlertDialog
    v-else-if="dialog?.kind === 'remove'"
    :visible="true"
    :is-confirmation="true"
    :is-dangerous-action="true"
    :title="tGrid('base.grid.column.deleteTitle', { column: dialog.column.label })"
    :message="tGrid('base.grid.column.deleteMessage')"
    :risk-message="dialog.error ?? ''"
    :confirm-text="tGrid('base.grid.column.deleteConfirm')"
    :cancel-text="tGrid('base.grid.action.cancel')"
    @confirm="emit('submitRemove')"
    @cancel="emit('close')"
    @close="emit('close')"
  />

  <!-- 编辑选项 -->
  <Modal
    v-else-if="dialog?.kind === 'options'"
    :is-visible="true"
    :title="tGrid('base.grid.column.optionsTitle', { column: dialog.column.label })"
    width="580px"
    @close="emit('close')"
  >
    <div v-if="dialog?.kind === 'options'" class="base-grid__dialog-body" data-column-dialog="options">
      <div class="base-grid__option-list">
        <div
          v-for="(item, index) in dialog.drafts"
          :key="item.key"
          class="base-grid__option-row"
          :data-option-index="index"
        >
          <div class="base-grid__option-name">
            <CustomTextInput
              size="compact"
              :model-value="item.name"
              :placeholder="tGrid('base.grid.column.optionsNamePlaceholder')"
              :disabled="dialog.busy"
              @update:model-value="emit('updateOption', item.key, { name: $event })"
            />
          </div>
          <div v-if="dialog.column.type === 'status'" class="base-grid__option-select">
            <CustomSelect
              :model-value="item.category"
              :options="categorySelectOptions"
              :placeholder="tGrid('base.grid.column.optionsCategoryPlaceholder')"
              :disabled="dialog.busy"
              use-portal-to-body
              @update:model-value="emit('updateOption', item.key, { category: $event })"
            />
          </div>
          <div class="base-grid__option-select">
            <CustomSelect
              :model-value="item.color"
              :options="colorSelectOptions"
              :placeholder="tGrid('base.grid.column.optionsColorPlaceholder')"
              :disabled="dialog.busy"
              use-portal-to-body
              @update:model-value="emit('updateOption', item.key, { color: $event })"
            />
          </div>
          <div class="base-grid__option-row-actions">
            <IconButton
              size="xs"
              variant="ghost"
              :disabled="dialog.busy || index === 0"
              :label="tGrid('base.grid.column.optionsMoveUpAria')"
              @click="emit('moveOption', index, -1)"
            >
              <ChevronIcon direction="up" />
            </IconButton>
            <IconButton
              size="xs"
              variant="ghost"
              :disabled="dialog.busy || index === dialog.drafts.length - 1"
              :label="tGrid('base.grid.column.optionsMoveDownAria')"
              @click="emit('moveOption', index, 1)"
            >
              <ChevronIcon direction="down" />
            </IconButton>
            <IconButton
              size="xs"
              variant="ghost"
              tone="danger"
              :disabled="dialog.busy"
              :label="tGrid('base.grid.column.optionsRemoveAria')"
              @click="emit('removeOption', item.key)"
            >
              <DeleteIcon />
            </IconButton>
          </div>
        </div>
      </div>

      <div class="base-grid__option-toolbar">
        <BaseButton
          variant="secondary"
          size="sm"
          :disabled="dialog.busy"
          data-option-add="true"
          @click="emit('addOption')"
        >
          <template #icon><AddIcon /></template>
          {{ tGrid('base.grid.column.optionsAdd') }}
        </BaseButton>
      </div>

      <p v-if="dialog.error" class="base-grid__dialog-error" role="alert">
        {{ dialog.error }}
      </p>
    </div>
    <template #footer>
      <div v-if="dialog?.kind === 'options'" class="base-grid__dialog-footer">
        <BaseButton variant="secondary" size="sm" :disabled="dialog.busy" @click="emit('close')">
          {{ tGrid('base.grid.action.cancel') }}
        </BaseButton>
        <BaseButton
          variant="primary"
          size="sm"
          :disabled="dialog.busy"
          data-options-save="true"
          @click="emit('submitOptions')"
        >
          {{ tGrid('base.grid.column.optionsSave') }}
        </BaseButton>
      </div>
    </template>
  </Modal>

  <!-- 更改列类型（先预览影响与清空数，再确认；preview_stale 自动重新预览） -->
  <Modal
    v-else-if="dialog?.kind === 'changeType'"
    :is-visible="true"
    :title="tGrid('base.grid.column.changeTypeTitle', { column: dialog.column.label })"
    width="480px"
    @close="emit('close')"
  >
    <div
      v-if="dialog?.kind === 'changeType'"
      class="base-grid__dialog-body"
      data-column-dialog="changeType"
    >
      <label class="base-grid__dialog-field">
        <span class="base-grid__dialog-field-label">
          {{ tGrid('base.grid.column.changeTypeTargetLabel') }}
        </span>
        <CustomSelect
          :model-value="dialog.targetType"
          :options="typeSelectOptions"
          :disabled="dialog.busy"
          use-portal-to-body
          @update:model-value="emit('selectTargetType', $event)"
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

      <p
        v-if="dialog.error && !dialog.previewStale"
        class="base-grid__dialog-error"
        role="alert"
      >
        {{ dialog.error }}
      </p>
    </div>

    <template #footer>
      <div v-if="dialog?.kind === 'changeType'" class="base-grid__dialog-footer">
        <BaseButton variant="secondary" size="sm" :disabled="dialog.busy" @click="emit('close')">
          {{ tGrid('base.grid.action.cancel') }}
        </BaseButton>
        <BaseButton
          v-if="dialog.targetType !== dialog.column.type"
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
          :disabled="!canConfirmTypeChange"
          data-change-type-confirm="true"
          @click="emit('confirmTypeChange')"
        >
          {{ tGrid('base.grid.column.changeTypeConfirm') }}
        </BaseButton>
      </div>
    </template>
  </Modal>
</template>

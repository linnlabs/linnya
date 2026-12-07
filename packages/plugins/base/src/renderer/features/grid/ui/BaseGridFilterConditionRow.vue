<script setup lang="ts">
import type { SemanticRecordCondition } from '@app/schemas/semantic-field-values';
import {
  BaseButton,
  CustomSelect,
  CustomTextInput,
  IconButton,
  type CustomSelectOption,
  type CustomSelectOptionValue,
} from '@linnya/renderer-ui';
import { DeleteIcon } from '@linnya/renderer-ui/icons';
import { computed } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  createConditionForOperator,
  getAvailableComparisonsForColumn,
  getComparisonMessageKey,
} from '../functions/gridViewQuery';

const props = withDefaults(
  defineProps<{
    condition: SemanticRecordCondition;
    columns: readonly BaseGridColumn[];
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  update: [condition: SemanticRecordCondition];
  remove: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const currentColumn = computed<BaseGridColumn | undefined>(() =>
  props.columns.find(c => c.id === props.condition.fieldId) ?? props.columns[0]
);

const columnOptions = computed<readonly CustomSelectOption[]>(() =>
  props.columns.map(col => ({ value: col.id, label: col.label }))
);

const operatorOptions = computed<readonly CustomSelectOption[]>(() => {
  const col = currentColumn.value;
  if (!col) return [];
  return getAvailableComparisonsForColumn(col.type).map(op => ({
    value: op,
    label: tGrid(getComparisonMessageKey(op)),
  }));
});

const booleanOptions = computed<readonly CustomSelectOption[]>(() => [
  { value: 'true', label: tGrid('base.grid.checkbox.yes') },
  { value: 'false', label: tGrid('base.grid.checkbox.no') },
]);

const selectValueOptions = computed<readonly CustomSelectOption[]>(() =>
  (currentColumn.value?.options ?? [])
    .filter((opt): opt is typeof opt & { readonly id: string } => typeof opt.id === 'string')
    .map(opt => ({ value: opt.id, label: opt.name }))
);

const targetKindOptions = computed<readonly CustomSelectOption[]>(() => [
  { value: 'record', label: tGrid('base.grid.filter.targetRecord') },
  { value: 'document', label: tGrid('base.grid.filter.targetDocument') },
]);

const actorKindOptions = computed<readonly CustomSelectOption[]>(() => [
  { value: 'user', label: tGrid('base.grid.filter.actorUser') },
  { value: 'agent', label: tGrid('base.grid.filter.actorAgent') },
  { value: 'external', label: tGrid('base.grid.filter.actorExternal') },
]);

function onColumnChange(nextFieldId: CustomSelectOptionValue): void {
  const nextCol = props.columns.find(c => c.id === String(nextFieldId));
  if (!nextCol) return;
  const available = getAvailableComparisonsForColumn(nextCol.type);
  const nextOp = available.includes(props.condition.kind) ? props.condition.kind : available[0];
  emit('update', createConditionForOperator(nextCol, nextOp));
}

function onOperatorChange(nextOp: CustomSelectOptionValue): void {
  const col = currentColumn.value;
  if (!col) return;
  const available = getAvailableComparisonsForColumn(col.type);
  const matched = available.find(op => op === String(nextOp));
  if (!matched) return;
  emit('update', createConditionForOperator(col, matched));
}

function parseScalarForColumn(raw: string): string | number {
  if (currentColumn.value?.type === 'number') {
    const trimmed = raw.trim();
    if (trimmed.length > 0 && Number.isFinite(Number(trimmed))) {
      return Number(trimmed);
    }
  }
  return raw;
}

function onScalarInput(raw: string): void {
  const c = props.condition;
  if (c.kind === 'contains' || c.kind === 'not_contains') {
    emit('update', { ...c, value: raw });
    return;
  }
  if (c.kind === 'equals' || c.kind === 'not_equals' || c.kind === 'gt' || c.kind === 'lt') {
    emit('update', { ...c, value: parseScalarForColumn(raw) });
  }
}

function onBooleanChange(next: CustomSelectOptionValue): void {
  const c = props.condition;
  const boolVal = String(next) === 'true';
  if (c.kind === 'checked' || c.kind === 'equals') {
    emit('update', { ...c, value: boolVal });
  }
}

function onSingleOptionChange(next: CustomSelectOptionValue): void {
  const c = props.condition;
  if (c.kind === 'equals') {
    emit('update', { ...c, value: String(next) });
  }
}

function toggleMultiOption(optionId: string): void {
  const c = props.condition;
  if (c.kind !== 'any_of' && c.kind !== 'none_of') return;
  const exists = c.optionIds.includes(optionId);
  const next = exists ? c.optionIds.filter(id => id !== optionId) : [...c.optionIds, optionId];
  emit('update', { ...c, optionIds: next });
}

function onBetweenChange(bound: 'min' | 'max', raw: string): void {
  const c = props.condition;
  if (c.kind !== 'between') return;
  const parsed = parseScalarForColumn(raw);
  emit('update', bound === 'min' ? { ...c, min: parsed } : { ...c, max: parsed });
}

function onReferenceKindChange(next: CustomSelectOptionValue): void {
  const c = props.condition;
  if (c.kind !== 'references') return;
  const kind = String(next) === 'document' ? 'document' : 'record';
  emit('update', { ...c, target: { ...c.target, kind } });
}

function onReferenceIdChange(raw: string): void {
  const c = props.condition;
  if (c.kind !== 'references') return;
  emit('update', { ...c, target: { ...c.target, id: raw } });
}

function onActorKindChange(next: CustomSelectOptionValue): void {
  const c = props.condition;
  if (c.kind !== 'actor_is') return;
  const kind = String(next);
  if (kind === 'external') {
    emit('update', { ...c, actor: { kind: 'external' } });
    return;
  }
  const prevId = c.actor.kind === 'external' ? '' : c.actor.id;
  emit('update', {
    ...c,
    actor: { kind: kind === 'agent' ? 'agent' : 'user', id: prevId },
  });
}

function onActorIdChange(raw: string): void {
  const c = props.condition;
  if (c.kind !== 'actor_is' || c.actor.kind === 'external') return;
  emit('update', { ...c, actor: { ...c.actor, id: raw } });
}

const isChoiceSingleEquals = computed(
  () =>
    props.condition.kind === 'equals' &&
    (currentColumn.value?.type === 'select' || currentColumn.value?.type === 'status') &&
    selectValueOptions.value.length > 0
);

const isBooleanCondition = computed(
  () =>
    props.condition.kind === 'checked' ||
    (props.condition.kind === 'equals' && currentColumn.value?.type === 'checkbox')
);
</script>

<template>
  <div class="base-grid-toolbar__cond-row" :data-condition-op="condition.kind">
    <CustomSelect
      class="base-grid-toolbar__cond-field"
      :model-value="condition.fieldId"
      :options="columnOptions"
      use-portal-to-body
      data-filter-field-select="true"
      @update:model-value="onColumnChange"
    />

    <CustomSelect
      class="base-grid-toolbar__cond-op"
      :model-value="condition.kind"
      :options="operatorOptions"
      use-portal-to-body
      data-filter-op-select="true"
      @update:model-value="onOperatorChange"
    />

    <template v-if="condition.kind === 'empty' || condition.kind === 'not_empty'" />

    <CustomSelect
      v-else-if="isBooleanCondition"
      class="base-grid-toolbar__cond-val"
      :model-value="String(condition.kind === 'checked' || condition.kind === 'equals' ? Boolean(condition.value) : true)"
      :options="booleanOptions"
      use-portal-to-body
      @update:model-value="onBooleanChange"
    />

    <CustomSelect
      v-else-if="isChoiceSingleEquals"
      class="base-grid-toolbar__cond-val"
      :model-value="condition.kind === 'equals' ? String(condition.value) : ''"
      :options="selectValueOptions"
      use-portal-to-body
      @update:model-value="onSingleOptionChange"
    />

    <div
      v-else-if="condition.kind === 'any_of' || condition.kind === 'none_of'"
      class="base-grid-toolbar__cond-options"
    >
      <BaseButton
        v-for="opt in selectValueOptions"
        :key="String(opt.value)"
        size="sm"
        :variant="condition.optionIds.includes(String(opt.value)) ? 'primary' : 'secondary'"
        :data-filter-option-id="String(opt.value)"
        @click="toggleMultiOption(String(opt.value))"
      >
        {{ opt.label }}
      </BaseButton>
    </div>

    <div v-else-if="condition.kind === 'between'" class="base-grid-toolbar__cond-between">
      <CustomTextInput
        size="compact"
        :model-value="String(condition.min)"
        :placeholder="tGrid('base.grid.filter.minPlaceholder')"
        @update:model-value="onBetweenChange('min', $event)"
      />
      <CustomTextInput
        size="compact"
        :model-value="String(condition.max)"
        :placeholder="tGrid('base.grid.filter.maxPlaceholder')"
        @update:model-value="onBetweenChange('max', $event)"
      />
    </div>

    <div v-else-if="condition.kind === 'references'" class="base-grid-toolbar__cond-pair">
      <CustomSelect
        :model-value="condition.target.kind"
        :options="targetKindOptions"
        use-portal-to-body
        @update:model-value="onReferenceKindChange"
      />
      <CustomTextInput
        size="compact"
        :model-value="condition.target.id"
        :placeholder="tGrid('base.grid.filter.targetIdPlaceholder')"
        @update:model-value="onReferenceIdChange"
      />
    </div>

    <div v-else-if="condition.kind === 'actor_is'" class="base-grid-toolbar__cond-pair">
      <CustomSelect
        :model-value="condition.actor.kind"
        :options="actorKindOptions"
        use-portal-to-body
        @update:model-value="onActorKindChange"
      />
      <CustomTextInput
        v-if="condition.actor.kind !== 'external'"
        size="compact"
        :model-value="condition.actor.id"
        :placeholder="tGrid('base.grid.filter.actorIdPlaceholder')"
        @update:model-value="onActorIdChange"
      />
    </div>

    <CustomTextInput
      v-else
      class="base-grid-toolbar__cond-val"
      size="compact"
      :model-value="'value' in condition ? String(condition.value) : ''"
      :placeholder="tGrid('base.grid.filter.valuePlaceholder')"
      data-filter-value-input="true"
      @update:model-value="onScalarInput"
    />

    <IconButton
      size="xs"
      variant="ghost"
      :label="tGrid('base.grid.filter.removeAria')"
      data-filter-remove="true"
      @click="emit('remove')"
    >
      <DeleteIcon />
    </IconButton>
  </div>
</template>

<script setup lang="ts">
import type { BaseFilter } from '@plugin/base/shared';
import {
  BaseButton,
  CustomCheckbox,
  CustomNumberInput,
  CustomSelect,
  CustomTextInput,
  DropdownPanel,
  IconButton,
  SimpleDatePicker,
  TimePicker,
  containsWithControlledPopups,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
  type CustomSelectOption,
  type CustomSelectOptionValue,
} from '@linnya/renderer-ui';
import { AddIcon, DeleteIcon } from '@linnya/renderer-ui/icons';
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  type CSSProperties,
} from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type {
  BaseGridAssigneeCandidate,
  BaseGridColumn,
  BaseGridRelationCandidate,
  BaseGridTableSource,
} from '../definitions/gridTypes';
import {
  actorIdentityKey,
  formatCalendarDateFromDate,
  formatDateTimeDisplay,
  formatLocalIsoInstant,
  parseCalendarDateToLocalDate,
  parseDateCellInput,
  parseDateTimeCellInput,
  parseInstantToLocalDate,
  resolveOptionColorTokens,
} from '../functions/cellValueParsing';
import {
  buildFilterFromDrafts,
  compileFilterDraftEntry,
  createFilterDraftForColumn,
  decomposeFilterToDrafts,
  getAvailableFilterOperatorsForColumn,
  isValueFreeOperator,
  switchFilterDraftField,
  switchFilterDraftOperator,
  type GridFilterDraftRow,
} from '../functions/gridFilterBuilder';
import {
  formatConditionSummary,
  formatRelativeDateSummary,
  getComparisonMessageKey,
  isRelativeDateOperator,
  type GridConditionGroup,
  type GridFilterOperator,
  type GridFilterSummaryLabelResolvers,
} from '../functions/gridViewQuery';

const props = withDefaults(
  defineProps<{
    anchorEl: HTMLElement;
    columns: readonly BaseGridColumn[];
    filter: BaseFilter;
    containerId?: string;
    searchRelationTargets?: BaseGridTableSource['searchRelationTargets'];
    listAssigneeCandidates?: BaseGridTableSource['listAssigneeCandidates'];
    labelResolvers?: GridFilterSummaryLabelResolvers;
    translate?: GridTranslateFn;
  }>(),
  {
    containerId: undefined,
    searchRelationTargets: undefined,
    listAssigneeCandidates: undefined,
    labelResolvers: undefined,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  'update:filter': [filter: BaseFilter];
  cacheRelationLabels: [columnId: string, items: readonly BaseGridRelationCandidate[]];
  cacheAssigneeLabels: [items: readonly BaseGridAssigneeCandidate[]];
  close: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const panelRef = ref<{ element: HTMLDivElement | null } | null>(null);
const floatingEl = computed(() => panelRef.value?.element ?? null);
const anchorRef = computed(() => props.anchorEl);

const { style: anchoredStyle } = useAnchoredPosition({
  open: computed(() => true),
  anchor: anchorRef,
  floating: floatingEl,
  placement: computed(() => ({
    side: 'bottom' as const,
    align: 'start' as const,
    gap: 8,
    viewportMargin: 8,
  })),
});

const panelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('popover'),
}));

function onDocumentMouseDown(event: MouseEvent): void {
  const target = event.target instanceof Node ? event.target : null;
  if (!target) return;
  if (props.anchorEl.contains(target)) return;
  if (floatingEl.value && containsWithControlledPopups(floatingEl.value, target)) return;
  if (
    target instanceof Element &&
    target.closest(
      '.sdp-panel, .linnya-time-picker__panel, .custom-select__options, .linnya-dropdown-panel'
    )
  ) {
    return;
  }
  emit('close');
}

useEscapeLayer({
  active: computed(() => true),
  onEscape: () => emit('close'),
});

let nextDraftSeq = 0;
const makeDraftId = (): string => `flt_${++nextDraftSeq}`;

const colById = computed(() => new Map(props.columns.map(col => [col.id, col])));
const matchKind = ref<BaseFilter['kind']>(props.filter.kind);
const drafts = ref<GridFilterDraftRow[]>([]);
const preservedGroups = ref<GridConditionGroup[]>([]);
let lastEmittedSignature: string | null = null;
let everHadRelativeDates = Boolean(props.filter.relativeDates?.length);

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

function hydrateFromPropFilter(filter: BaseFilter): void {
  if (filter.relativeDates && filter.relativeDates.length > 0) {
    everHadRelativeDates = true;
  }
  const sig = canonicalJson(filter);
  if (sig === lastEmittedSignature) return;
  lastEmittedSignature = sig;
  const decomposed = decomposeFilterToDrafts(filter, props.columns, makeDraftId);
  matchKind.value = decomposed.kind;
  drafts.value = [...decomposed.drafts];
  preservedGroups.value = [...decomposed.preservedGroups];
}

watch(
  () => props.filter,
  next => {
    hydrateFromPropFilter(next);
  },
  { immediate: true, deep: true }
);

function commitCurrentFilter(forceClearRelativeDates = false): void {
  const hasDraftRelativeDate = drafts.value.some(d => isRelativeDateOperator(d.kind));
  if (hasDraftRelativeDate) {
    everHadRelativeDates = true;
  }
  const built = buildFilterFromDrafts(
    matchKind.value,
    drafts.value,
    preservedGroups.value,
    props.columns,
    props.translate,
    { includeEmptyRelativeDates: forceClearRelativeDates || everHadRelativeDates }
  );
  const sig = canonicalJson(built);
  if (sig === lastEmittedSignature) return;
  lastEmittedSignature = sig;
  emit('update:filter', built);
}

// ---------- 可选候选（关系目标与负责人）----------
const assigneeCandidates = shallowRef<readonly BaseGridAssigneeCandidate[]>([]);
const relationCandidatesByCol = ref<Record<string, readonly BaseGridRelationCandidate[]>>({});
const loadingRelationCols = new Set<string>();

async function loadAssigneeCandidates(): Promise<void> {
  if (!props.listAssigneeCandidates || !props.containerId) return;
  try {
    const items = await props.listAssigneeCandidates(props.containerId);
    assigneeCandidates.value = items;
    if (items.length > 0) emit('cacheAssigneeLabels', items);
  } catch {
    assigneeCandidates.value = [];
  }
}

async function ensureRelationCandidates(column: BaseGridColumn): Promise<void> {
  if (!props.searchRelationTargets || !props.containerId) return;
  if (column.id in relationCandidatesByCol.value || loadingRelationCols.has(column.id)) return;
  loadingRelationCols.add(column.id);
  try {
    const items = await props.searchRelationTargets({
      containerId: props.containerId,
      columnId: column.id,
      targetTableId: column.targetTableId,
      query: '',
    });
    relationCandidatesByCol.value = {
      ...relationCandidatesByCol.value,
      [column.id]: items,
    };
    if (items.length > 0) emit('cacheRelationLabels', column.id, items);
  } catch {
    relationCandidatesByCol.value = {
      ...relationCandidatesByCol.value,
      [column.id]: [],
    };
  } finally {
    loadingRelationCols.delete(column.id);
  }
}

watch(
  drafts,
  rows => {
    for (const row of rows) {
      const col = colById.value.get(row.fieldId);
      if (col?.type === 'relation' && row.kind === 'references') {
        void ensureRelationCandidates(col);
      }
    }
  },
  { immediate: true }
);

onMounted(() => {
  document.addEventListener('mousedown', onDocumentMouseDown, true);
  void loadAssigneeCandidates();
});

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentMouseDown, true);
});

// ---------- 下拉选项投影 ----------
const matchKindOptions = computed<readonly CustomSelectOption<BaseFilter['kind']>[]>(() => [
  { value: 'all', text: tGrid('base.grid.filter.matchAll') },
  { value: 'any', text: tGrid('base.grid.filter.matchAny') },
]);

const fieldOptions = computed<readonly CustomSelectOption<string>[]>(() =>
  props.columns.map(col => ({ value: col.id, text: col.label }))
);

const boolOptions = computed<readonly CustomSelectOption<string>[]>(() => [
  { value: 'true', text: tGrid('base.grid.checkbox.yes') },
  { value: 'false', text: tGrid('base.grid.checkbox.no') },
]);

const targetKindOptions = computed<readonly CustomSelectOption<'record' | 'document'>[]>(() => [
  { value: 'record', text: tGrid('base.grid.filter.targetRecord') },
  { value: 'document', text: tGrid('base.grid.filter.targetDocument') },
]);

const actorKindOptions = computed<readonly CustomSelectOption<'user' | 'agent' | 'external'>[]>(
  () => [
    { value: 'user', text: tGrid('base.grid.filter.actorUser') },
    { value: 'agent', text: tGrid('base.grid.filter.actorAgent') },
    { value: 'external', text: tGrid('base.grid.filter.actorExternal') },
  ]
);

const assigneeCandidateSelectOptions = computed<readonly CustomSelectOption<string>[]>(() =>
  assigneeCandidates.value.map(item => ({
    value: actorIdentityKey(item.actor),
    text: item.label,
  }))
);

function operatorOptionsFor(column: BaseGridColumn | undefined): readonly CustomSelectOption<GridFilterOperator>[] {
  if (!column) return [];
  return getAvailableFilterOperatorsForColumn(column.type).map(op => ({
    value: op,
    text: resolveGridText(props.translate, getComparisonMessageKey(op, column.type)),
  }));
}

function choiceSelectOptionsFor(column: BaseGridColumn | undefined): readonly CustomSelectOption<string>[] {
  return (column?.options ?? [])
    .filter((opt): opt is typeof opt & { readonly id: string } => typeof opt.id === 'string')
    .map(opt => ({ value: opt.id, text: opt.name }));
}

function relationSelectOptionsFor(columnId: string): readonly CustomSelectOption<string>[] {
  return (relationCandidatesByCol.value[columnId] ?? []).map(item => ({
    value: `${item.kind}:${item.id}`,
    text: item.title,
  }));
}

function validationHintFor(draft: GridFilterDraftRow): string | null {
  const compiled = compileFilterDraftEntry(
    draft,
    colById.value.get(draft.fieldId),
    props.translate
  );
  return compiled.ok ? null : compiled.message;
}

// ---------- 行编辑动作 ----------
function updateMatchKind(value: CustomSelectOptionValue): void {
  const next: BaseFilter['kind'] = String(value) === 'any' ? 'any' : 'all';
  if (next === matchKind.value) return;
  matchKind.value = next;
  commitCurrentFilter();
}

function addCondition(): void {
  const defaultColumn = props.columns[0];
  if (!defaultColumn) return;
  addConditionForColumn(defaultColumn.id);
}

function addConditionForColumn(columnId: string): void {
  const targetColumn = colById.value.get(columnId) ?? props.columns[0];
  if (!targetColumn) return;
  const nextDraft = createFilterDraftForColumn(targetColumn, makeDraftId());
  drafts.value = [...drafts.value, nextDraft];
  const compiled = compileFilterDraftEntry(nextDraft, targetColumn, props.translate);
  if (compiled.ok) {
    commitCurrentFilter();
  }
}

function replaceDraft(index: number, nextDraft: GridFilterDraftRow): void {
  drafts.value = drafts.value.map((item, idx) => (idx === index ? nextDraft : item));
  commitCurrentFilter();
}

function patchDraft(index: number, patch: Partial<GridFilterDraftRow>): void {
  const current = drafts.value[index];
  if (!current) return;
  replaceDraft(index, { ...current, ...patch });
}

function updateDraftField(index: number, value: CustomSelectOptionValue): void {
  const nextCol = colById.value.get(String(value));
  const current = drafts.value[index];
  if (!nextCol || !current) return;
  const nextDraft = switchFilterDraftField(current, nextCol);
  drafts.value = drafts.value.map((item, idx) => (idx === index ? nextDraft : item));
  commitCurrentFilter();
}

function updateDraftOperator(index: number, value: CustomSelectOptionValue): void {
  const current = drafts.value[index];
  const col = current ? colById.value.get(current.fieldId) : undefined;
  if (!current || !col) return;
  const nextDraft = switchFilterDraftOperator(current, col, String(value) as GridFilterOperator);
  replaceDraft(index, nextDraft);
}

function updateRelativeDays(index: number, raw: number | string): void {
  patchDraft(index, { relativeDaysText: String(raw) });
}

function stepRelativeDays(index: number, delta: 1 | -1): void {
  const current = drafts.value[index];
  if (!current) return;
  const parsed = Number(current.relativeDaysText.trim());
  const base = Number.isInteger(parsed) && parsed >= 1 ? parsed : 7;
  const next = Math.max(1, base + delta);
  patchDraft(index, { relativeDaysText: String(next) });
}

function resolveRelativeDaysModel(draft: GridFilterDraftRow): number | '' {
  const raw = draft.relativeDaysText.trim();
  if (!raw) return '';
  const num = Number(raw);
  return Number.isFinite(num) ? num : '';
}

function removeDraft(index: number): void {
  drafts.value = drafts.value.filter((_, idx) => idx !== index);
  commitCurrentFilter();
}

function removePreservedGroup(index: number): void {
  preservedGroups.value = preservedGroups.value.filter((_, idx) => idx !== index);
  commitCurrentFilter();
}

function clearAllConditions(): void {
  drafts.value = [];
  preservedGroups.value = [];
  matchKind.value = 'all';
  commitCurrentFilter();
}

function toggleMultiOption(index: number, optionId: string): void {
  const current = drafts.value[index];
  if (!current) return;
  const exists = current.optionIds.includes(optionId);
  const nextOptionIds = exists
    ? current.optionIds.filter(id => id !== optionId)
    : [...current.optionIds, optionId];
  replaceDraft(index, { ...current, optionIds: nextOptionIds });
}

function setSingleOption(index: number, value: CustomSelectOptionValue): void {
  const current = drafts.value[index];
  if (!current) return;
  replaceDraft(index, { ...current, optionIds: [String(value)] });
}

function setRelationCandidate(index: number, value: CustomSelectOptionValue): void {
  const current = drafts.value[index];
  if (!current) return;
  const raw = String(value);
  const sep = raw.indexOf(':');
  if (sep <= 0) return;
  const kind = raw.slice(0, sep) === 'document' ? 'document' : 'record';
  const id = raw.slice(sep + 1);
  replaceDraft(index, { ...current, targetKind: kind, targetId: id });
}

function setAssigneeCandidate(index: number, value: CustomSelectOptionValue): void {
  const current = drafts.value[index];
  if (!current) return;
  const raw = String(value);
  if (raw === 'external') {
    replaceDraft(index, { ...current, actorKind: 'external', actorId: '' });
    return;
  }
  const sep = raw.indexOf(':');
  if (sep <= 0) return;
  const kind = raw.slice(0, sep) === 'agent' ? 'agent' : 'user';
  const id = raw.slice(sep + 1);
  replaceDraft(index, { ...current, actorKind: kind, actorId: id });
}

function setActorKind(index: number, value: CustomSelectOptionValue): void {
  const current = drafts.value[index];
  if (!current) return;
  const raw = String(value);
  const actorKind: 'user' | 'agent' | 'external' =
    raw === 'external' ? 'external' : raw === 'agent' ? 'agent' : 'user';
  const actorId =
    actorKind === 'external'
      ? ''
      : actorKind === 'user' && !current.actorId
        ? 'local'
        : current.actorId;
  replaceDraft(index, { ...current, actorKind, actorId });
}

function currentAssigneeKey(draft: GridFilterDraftRow): string {
  if (draft.actorKind === 'external') return 'external';
  return draft.actorId ? `${draft.actorKind}:${draft.actorId}` : '';
}

function currentRelationKey(draft: GridFilterDraftRow): string {
  return draft.targetId ? `${draft.targetKind}:${draft.targetId}` : '';
}

// ---------- 日期与日期时间辅助 ----------
function resolveDraftDate(raw: string, isDateOnly: boolean): Date | null {
  if (isDateOnly) {
    const parsed = parseDateCellInput(raw);
    if (parsed.ok && typeof parsed.value === 'string') {
      return parseCalendarDateToLocalDate(parsed.value);
    }
    return null;
  }
  const parsed = parseDateTimeCellInput(raw);
  if (parsed.ok && typeof parsed.value === 'string') {
    return parseInstantToLocalDate(parsed.value);
  }
  return null;
}

function applyPickedDate(
  index: number,
  field: 'textValue' | 'minText' | 'maxText',
  picked: Date | null,
  isDateOnly: boolean
): void {
  const current = drafts.value[index];
  if (!current || !picked) return;
  if (isDateOnly) {
    replaceDraft(index, { ...current, [field]: formatCalendarDateFromDate(picked) });
    return;
  }
  const prev = resolveDraftDate(current[field], false);
  const merged = new Date(
    picked.getFullYear(),
    picked.getMonth(),
    picked.getDate(),
    prev ? prev.getHours() : 9,
    prev ? prev.getMinutes() : 0,
    0,
    0
  );
  replaceDraft(index, {
    ...current,
    [field]: formatDateTimeDisplay(formatLocalIsoInstant(merged)),
  });
}

function applyPickedTime(
  index: number,
  field: 'textValue' | 'minText' | 'maxText',
  picked: Date | null
): void {
  const current = drafts.value[index];
  if (!current || !picked) return;
  const prev = resolveDraftDate(current[field], false) ?? new Date();
  const merged = new Date(
    prev.getFullYear(),
    prev.getMonth(),
    prev.getDate(),
    picked.getHours(),
    picked.getMinutes(),
    0,
    0
  );
  replaceDraft(index, {
    ...current,
    [field]: formatDateTimeDisplay(formatLocalIsoInstant(merged)),
  });
}

function formatPreservedGroupSummary(group: GridConditionGroup): string {
  const innerParts = [
    ...group.terms.map(term =>
      formatConditionSummary(
        term,
        colById.value.get(term.fieldId),
        props.translate,
        props.labelResolvers
      )
    ),
    ...(group.relativeDates ?? []).map(rel =>
      formatRelativeDateSummary(rel, colById.value.get(rel.fieldId), props.translate)
    ),
  ];
  const inner = innerParts.join(group.kind === 'any' ? ' / ' : ' & ');
  return tGrid('base.grid.filter.nestedGroupLabel', { summary: inner });
}

const hasAnyEntries = computed(() => drafts.value.length > 0 || preservedGroups.value.length > 0);

defineExpose({
  addConditionForColumn,
});
</script>

<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="true"
      direction="down"
      class="base-grid-toolbar__popover base-grid-toolbar__popover--filter"
      :style="panelStyle"
      data-toolbar-popover="filter"
    >
      <div v-if="hasAnyEntries" class="base-grid-toolbar__filter-head">
        <span class="base-grid-toolbar__filter-head-label">
          {{ tGrid('base.grid.filter.matchPrefix') }}
        </span>
        <CustomSelect
          class="base-grid-toolbar__filter-match"
          :model-value="matchKind"
          :options="matchKindOptions"
          use-portal-to-body
          data-filter-match-select="true"
          @update:model-value="updateMatchKind"
        />
      </div>

      <div v-if="!hasAnyEntries" class="base-grid-toolbar__popover-empty">
        {{ tGrid('base.grid.filter.empty') }}
      </div>

      <div v-else class="base-grid-toolbar__filter-list">
        <div
          v-for="(group, gIdx) in preservedGroups"
          :key="`group:${gIdx}`"
          class="base-grid-toolbar__filter-row base-grid-toolbar__filter-row--group"
          data-filter-preserved-group="true"
        >
          <span class="base-grid-toolbar__filter-group-text">
            {{ formatPreservedGroupSummary(group) }}
          </span>
          <IconButton
            size="xs"
            variant="ghost"
            :label="tGrid('base.grid.filter.removeAria')"
            @click="removePreservedGroup(gIdx)"
          >
            <DeleteIcon />
          </IconButton>
        </div>

        <div
          v-for="(draft, idx) in drafts"
          :key="draft.id"
          class="base-grid-toolbar__filter-row-wrap"
          :data-filter-row-index="idx"
          :data-filter-field-id="draft.fieldId"
          :data-filter-op="draft.kind"
        >
          <div class="base-grid-toolbar__filter-row">
            <CustomSelect
              class="base-grid-toolbar__filter-col"
              :model-value="draft.fieldId"
              :options="fieldOptions"
              use-portal-to-body
              data-filter-row-field="true"
              @update:model-value="updateDraftField(idx, $event)"
            />

            <CustomSelect
              class="base-grid-toolbar__filter-op"
              :model-value="draft.kind"
              :options="operatorOptionsFor(colById.get(draft.fieldId))"
              use-portal-to-body
              data-filter-row-op="true"
              @update:model-value="updateDraftOperator(idx, $event)"
            />

            <div
              v-if="!isValueFreeOperator(draft.kind)"
              class="base-grid-toolbar__filter-val"
              data-filter-row-value="true"
            >
              <!-- 相对日期滚动天数：未来 N 天内 / 过去 N 天内 -->
              <div
                v-if="draft.kind === 'relative:next_days' || draft.kind === 'relative:past_days'"
                class="base-grid-toolbar__filter-rel-days"
                data-filter-relative-days-wrap="true"
              >
                <CustomNumberInput
                  :model-value="resolveRelativeDaysModel(draft)"
                  :min="1"
                  :step="1"
                  :input-width="76"
                  :show-spin-buttons="true"
                  :aria-label="tGrid('base.grid.filter.rel.daysAria')"
                  data-filter-relative-days="true"
                  @update:model-value="updateRelativeDays(idx, $event)"
                  @step-up="stepRelativeDays(idx, 1)"
                  @step-down="stepRelativeDays(idx, -1)"
                />
                <span class="base-grid-toolbar__filter-rel-unit">
                  {{ tGrid('base.grid.filter.rel.daysUnit') }}
                </span>
              </div>

              <!-- 勾选列 -->
              <CustomSelect
                v-else-if="colById.get(draft.fieldId)?.type === 'checkbox'"
                :model-value="draft.boolValue ? 'true' : 'false'"
                :options="boolOptions"
                use-portal-to-body
                @update:model-value="patchDraft(idx, { boolValue: String($event) === 'true' })"
              />

              <!-- 单选 / 状态：equals -->
              <CustomSelect
                v-else-if="
                  (colById.get(draft.fieldId)?.type === 'select' ||
                    colById.get(draft.fieldId)?.type === 'status') &&
                  draft.kind === 'equals'
                "
                :model-value="draft.optionIds[0] ?? ''"
                :options="choiceSelectOptionsFor(colById.get(draft.fieldId))"
                :placeholder="tGrid('base.grid.filter.selectOptionsPlaceholder')"
                use-portal-to-body
                @update:model-value="setSingleOption(idx, $event)"
              />

              <!-- 单选 / 状态 / 多选：any_of / none_of -->
              <div
                v-else-if="draft.kind === 'any_of' || draft.kind === 'none_of'"
                class="base-grid-toolbar__filter-options"
                data-filter-multi-options="true"
              >
                <label
                  v-for="opt in colById.get(draft.fieldId)?.options ?? []"
                  :key="opt.id ?? opt.name"
                  class="base-grid-toolbar__filter-option-pill"
                  :data-filter-option-id="opt.id"
                >
                  <CustomCheckbox
                    :model-value="Boolean(opt.id && draft.optionIds.includes(opt.id))"
                    @update:model-value="opt.id && toggleMultiOption(idx, opt.id)"
                  />
                  <span
                    class="base-grid-toolbar__filter-option-dot"
                    :style="{ backgroundColor: resolveOptionColorTokens(opt.color).dot }"
                    aria-hidden="true"
                  />
                  <span class="base-grid-toolbar__filter-option-name">{{ opt.name }}</span>
                </label>
              </div>

              <!-- 关系列：references -->
              <template v-else-if="draft.kind === 'references'">
                <CustomSelect
                  v-if="searchRelationTargets && containerId && relationSelectOptionsFor(draft.fieldId).length > 0"
                  :model-value="currentRelationKey(draft)"
                  :options="relationSelectOptionsFor(draft.fieldId)"
                  :placeholder="tGrid('base.grid.filter.selectTargetPlaceholder')"
                  use-portal-to-body
                  data-filter-relation-select="true"
                  @update:model-value="setRelationCandidate(idx, $event)"
                />
                <div v-else class="base-grid-toolbar__filter-compound">
                  <CustomSelect
                    class="base-grid-toolbar__filter-kind"
                    :model-value="draft.targetKind"
                    :options="targetKindOptions"
                    use-portal-to-body
                    @update:model-value="
                      patchDraft(idx, {
                        targetKind: String($event) === 'document' ? 'document' : 'record',
                      })
                    "
                  />
                  <CustomTextInput
                    size="compact"
                    :model-value="draft.targetId"
                    :placeholder="tGrid('base.grid.filter.targetIdPlaceholder')"
                    data-filter-target-id="true"
                    @update:model-value="patchDraft(idx, { targetId: $event })"
                  />
                </div>
              </template>

              <!-- 负责人列：actor_is -->
              <template v-else-if="draft.kind === 'actor_is'">
                <CustomSelect
                  v-if="assigneeCandidateSelectOptions.length > 0"
                  :model-value="currentAssigneeKey(draft)"
                  :options="assigneeCandidateSelectOptions"
                  :placeholder="tGrid('base.grid.filter.selectAssigneePlaceholder')"
                  use-portal-to-body
                  data-filter-assignee-select="true"
                  @update:model-value="setAssigneeCandidate(idx, $event)"
                />
                <div v-else class="base-grid-toolbar__filter-compound">
                  <CustomSelect
                    class="base-grid-toolbar__filter-kind"
                    :model-value="draft.actorKind"
                    :options="actorKindOptions"
                    use-portal-to-body
                    @update:model-value="setActorKind(idx, $event)"
                  />
                  <CustomTextInput
                    v-if="draft.actorKind !== 'external'"
                    size="compact"
                    :model-value="draft.actorId"
                    :placeholder="tGrid('base.grid.filter.actorIdPlaceholder')"
                    data-filter-actor-id="true"
                    @update:model-value="patchDraft(idx, { actorId: $event })"
                  />
                </div>
              </template>

              <!-- 日期列：单值与区间 -->
              <div
                v-else-if="colById.get(draft.fieldId)?.type === 'date' && draft.kind === 'between'"
                class="base-grid-toolbar__filter-range"
              >
                <div class="base-grid-toolbar__filter-date-cell">
                  <CustomTextInput
                    size="compact"
                    :model-value="draft.minText"
                    :placeholder="tGrid('base.grid.date.placeholder')"
                    data-filter-min-input="true"
                    @update:model-value="patchDraft(idx, { minText: $event })"
                  />
                  <SimpleDatePicker
                    :model-value="resolveDraftDate(draft.minText, true)"
                    @update:model-value="applyPickedDate(idx, 'minText', $event, true)"
                  />
                </div>
                <span class="base-grid-toolbar__filter-tilde" aria-hidden="true">~</span>
                <div class="base-grid-toolbar__filter-date-cell">
                  <CustomTextInput
                    size="compact"
                    :model-value="draft.maxText"
                    :placeholder="tGrid('base.grid.date.placeholder')"
                    data-filter-max-input="true"
                    @update:model-value="patchDraft(idx, { maxText: $event })"
                  />
                  <SimpleDatePicker
                    :model-value="resolveDraftDate(draft.maxText, true)"
                    @update:model-value="applyPickedDate(idx, 'maxText', $event, true)"
                  />
                </div>
              </div>
              <div
                v-else-if="colById.get(draft.fieldId)?.type === 'date'"
                class="base-grid-toolbar__filter-date-cell"
              >
                <CustomTextInput
                  size="compact"
                  :model-value="draft.textValue"
                  :placeholder="tGrid('base.grid.date.placeholder')"
                  data-filter-value-input="true"
                  @update:model-value="patchDraft(idx, { textValue: $event })"
                />
                <SimpleDatePicker
                  :model-value="resolveDraftDate(draft.textValue, true)"
                  @update:model-value="applyPickedDate(idx, 'textValue', $event, true)"
                />
              </div>

              <!-- 日期时间 / 周期列：单值与区间 -->
              <div
                v-else-if="
                  colById.get(draft.fieldId)?.type === 'datetime' && draft.kind === 'between'
                "
                class="base-grid-toolbar__filter-range base-grid-toolbar__filter-range--stacked"
              >
                <div class="base-grid-toolbar__filter-date-cell">
                  <CustomTextInput
                    size="compact"
                    :model-value="draft.minText"
                    :placeholder="tGrid('base.grid.datetime.placeholder')"
                    data-filter-min-input="true"
                    @update:model-value="patchDraft(idx, { minText: $event })"
                  />
                  <SimpleDatePicker
                    :model-value="resolveDraftDate(draft.minText, false)"
                    @update:model-value="applyPickedDate(idx, 'minText', $event, false)"
                  />
                  <TimePicker
                    :model-value="resolveDraftDate(draft.minText, false)"
                    :aria-label="tGrid('base.grid.datetime.timeLabel')"
                    @update:model-value="applyPickedTime(idx, 'minText', $event)"
                  />
                </div>
                <div class="base-grid-toolbar__filter-date-cell">
                  <CustomTextInput
                    size="compact"
                    :model-value="draft.maxText"
                    :placeholder="tGrid('base.grid.datetime.placeholder')"
                    data-filter-max-input="true"
                    @update:model-value="patchDraft(idx, { maxText: $event })"
                  />
                  <SimpleDatePicker
                    :model-value="resolveDraftDate(draft.maxText, false)"
                    @update:model-value="applyPickedDate(idx, 'maxText', $event, false)"
                  />
                  <TimePicker
                    :model-value="resolveDraftDate(draft.maxText, false)"
                    :aria-label="tGrid('base.grid.datetime.timeLabel')"
                    @update:model-value="applyPickedTime(idx, 'maxText', $event)"
                  />
                </div>
              </div>
              <div
                v-else-if="
                  colById.get(draft.fieldId)?.type === 'datetime' ||
                  colById.get(draft.fieldId)?.type === 'recurrence'
                "
                class="base-grid-toolbar__filter-date-cell"
              >
                <CustomTextInput
                  size="compact"
                  :model-value="draft.textValue"
                  :placeholder="tGrid('base.grid.datetime.placeholder')"
                  data-filter-value-input="true"
                  @update:model-value="patchDraft(idx, { textValue: $event })"
                />
                <SimpleDatePicker
                  :model-value="resolveDraftDate(draft.textValue, false)"
                  @update:model-value="applyPickedDate(idx, 'textValue', $event, false)"
                />
                <TimePicker
                  :model-value="resolveDraftDate(draft.textValue, false)"
                  :aria-label="tGrid('base.grid.datetime.timeLabel')"
                  @update:model-value="applyPickedTime(idx, 'textValue', $event)"
                />
              </div>

              <!-- 数字区间 -->
              <div
                v-else-if="colById.get(draft.fieldId)?.type === 'number' && draft.kind === 'between'"
                class="base-grid-toolbar__filter-range"
              >
                <CustomTextInput
                  size="compact"
                  :model-value="draft.minText"
                  :placeholder="tGrid('base.grid.filter.minPlaceholder')"
                  data-filter-min-input="true"
                  @update:model-value="patchDraft(idx, { minText: $event })"
                />
                <span class="base-grid-toolbar__filter-tilde" aria-hidden="true">~</span>
                <CustomTextInput
                  size="compact"
                  :model-value="draft.maxText"
                  :placeholder="tGrid('base.grid.filter.maxPlaceholder')"
                  data-filter-max-input="true"
                  @update:model-value="patchDraft(idx, { maxText: $event })"
                />
              </div>

              <!-- 文本 / 网址 / 数字单值 -->
              <CustomTextInput
                v-else
                size="compact"
                :model-value="draft.textValue"
                :placeholder="tGrid('base.grid.filter.valuePlaceholder')"
                data-filter-value-input="true"
                @update:model-value="patchDraft(idx, { textValue: $event })"
              />
            </div>

            <IconButton
              size="xs"
              variant="ghost"
              :label="tGrid('base.grid.filter.removeAria')"
              data-filter-remove="true"
              @click="removeDraft(idx)"
            >
              <DeleteIcon />
            </IconButton>
          </div>

          <p
            v-if="validationHintFor(draft)"
            class="base-grid-toolbar__filter-hint"
            data-filter-row-hint="true"
          >
            {{ validationHintFor(draft) }}
          </p>
        </div>
      </div>

      <div class="base-grid-toolbar__popover-foot">
        <BaseButton
          size="sm"
          variant="ghost"
          :disabled="columns.length === 0"
          data-filter-add="true"
          @click="addCondition"
        >
          <template #icon><AddIcon /></template>
          {{ tGrid('base.grid.filter.addCondition') }}
        </BaseButton>
        <BaseButton
          v-if="hasAnyEntries"
          size="sm"
          variant="ghost"
          data-filter-clear="true"
          @click="clearAllConditions"
        >
          {{ tGrid('base.grid.toolbar.clearAll') }}
        </BaseButton>
      </div>
    </DropdownPanel>
  </Teleport>
</template>

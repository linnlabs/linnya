<script setup lang="ts">
import { useBasePopoverPress } from '../../../shared/orchestration/useBasePopoverPress';
import type { BaseFilter } from '@plugin/base/shared';
import BaseToolbarPanel from '../../../shared/ui/BaseToolbarPanel.vue';
import BaseGridFilterValueEditor from './BaseGridFilterValueEditor.vue';
import {
  BaseButton,
  CustomSelect,
  IconButton,
  PopoverText,
  useEscapeLayer,
  type CustomSelectOption,
  type CustomSelectOptionValue,
} from '@linnya/renderer-ui';
import { AddIcon, DeleteIcon } from '@linnya/renderer-ui/icons';
import { errorToString } from '@linnya/foundation';
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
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
import { actorIdentityKey } from '../functions/cellValueParsing';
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

useBasePopoverPress({
  boundaries: () => [props.anchorEl, floatingEl.value],
  keepOpen: target => target instanceof Element && Boolean(target.closest('.sdp-panel, .linnya-time-picker__panel, .custom-select__options, .linnya-dropdown-panel')),
  onOutside: () => emit('close'),
});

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
/** 候选读取失败的原因，代替“没有可选目标/负责人”写在选择框里。 */
const assigneeLoadError = shallowRef<string | null>(null);
const relationLoadErrorByCol = ref<Record<string, string>>({});
const loadingRelationCols = new Set<string>();

async function loadAssigneeCandidates(): Promise<void> {
  if (!props.listAssigneeCandidates || !props.containerId) return;
  assigneeLoadError.value = null;
  try {
    const items = await props.listAssigneeCandidates(props.containerId);
    assigneeCandidates.value = items;
    if (items.length > 0) emit('cacheAssigneeLabels', items);
  } catch (error) {
    assigneeCandidates.value = [];
    assigneeLoadError.value = tGrid('base.grid.assignee.loadFailed', {
      reason: errorToString(error),
    });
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
  } catch (error) {
    relationCandidatesByCol.value = {
      ...relationCandidatesByCol.value,
      [column.id]: [],
    };
    relationLoadErrorByCol.value = {
      ...relationLoadErrorByCol.value,
      [column.id]: tGrid('base.grid.relation.candidatesFailed', {
        reason: errorToString(error),
      }),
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
  void loadAssigneeCandidates();
});

// ---------- 下拉选项投影 ----------
const matchKindOptions = computed<readonly CustomSelectOption<BaseFilter['kind']>[]>(() => [
  { value: 'all', text: tGrid('base.grid.filter.matchAll') },
  { value: 'any', text: tGrid('base.grid.filter.matchAny') },
]);

const fieldOptions = computed<readonly CustomSelectOption<string>[]>(() =>
  props.columns.map(col => ({ value: col.id, text: col.label }))
);

const assigneeCandidateSelectOptions = computed<readonly CustomSelectOption<string>[]>(() => {
  if (!props.listAssigneeCandidates || !props.containerId) {
    return [
      { value: 'user:local', text: tGrid('base.grid.filter.actorLocal') },
      { value: 'external', text: tGrid('base.grid.filter.actorExternal') },
    ];
  }
  return assigneeCandidates.value.map(item => ({
    value: actorIdentityKey(item.actor),
    text: item.label,
  }));
});

function operatorOptionsFor(column: BaseGridColumn | undefined): readonly CustomSelectOption<GridFilterOperator>[] {
  if (!column) return [];
  return getAvailableFilterOperatorsForColumn(column.type).map(op => ({
    value: op,
    text: resolveGridText(props.translate, getComparisonMessageKey(op, column.type)),
  }));
}

function relationSelectOptionsFor(columnId: string): readonly CustomSelectOption<string>[] {
  return (relationCandidatesByCol.value[columnId] ?? []).map(item => ({
    value: `${item.kind}:${item.id}`,
    text: item.title,
  }));
}

function relationPlaceholder(draft: GridFilterDraftRow): string {
  if (draft.targetId) return tGrid('base.grid.filter.targetUnavailable');
  const failed = relationLoadErrorByCol.value[draft.fieldId];
  if (failed) return failed;
  const candidates = relationCandidatesByCol.value[draft.fieldId];
  if (!props.searchRelationTargets || !props.containerId || candidates?.length === 0) {
    return tGrid('base.grid.filter.noTargets');
  }
  return tGrid('base.grid.filter.selectTargetPlaceholder');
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

/** 从列头菜单进来：这一列已有条件就接着改它，没有才新加一条，反复点不会叠出重复条件。 */
function showConditionForColumn(columnId: string): void {
  if (drafts.value.some(draft => draft.fieldId === columnId)) return;
  addConditionForColumn(columnId);
}

function replaceDraft(index: number, nextDraft: GridFilterDraftRow): void {
  drafts.value = drafts.value.map((item, idx) => (idx === index ? nextDraft : item));
  commitCurrentFilter();
}

function updateDraft(index: number, update: (current: GridFilterDraftRow) => GridFilterDraftRow): void {
  const current = drafts.value[index];
  if (!current) return;
  replaceDraft(index, update(current));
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
  showConditionForColumn,
});
</script>

<template>
  <BaseToolbarPanel
    ref="panelRef"
    :anchor-el="anchorEl"
    class="base-grid-toolbar__popover--filter"
    data-toolbar-popover="filter"
  >
    <PopoverText v-if="!hasAnyEntries" kind="empty" as="p">
      {{ tGrid('base.grid.filter.empty') }}
    </PopoverText>

    <div v-else class="base-toolbar-panel__form">
      <div class="base-grid-toolbar__filter-head">
        <PopoverText kind="label" as="span">
          {{ tGrid('base.grid.filter.matchPrefix') }}
        </PopoverText>
        <CustomSelect
          class="base-grid-toolbar__filter-match"
          :model-value="matchKind"
          :options="matchKindOptions"
          use-portal-to-body
          data-filter-match-select="true"
          @update:model-value="updateMatchKind"
        />
      </div>

      <div class="base-grid-toolbar__filter-list">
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
            tone="danger"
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

            <BaseGridFilterValueEditor
              v-if="!isValueFreeOperator(draft.kind)"
              :draft="draft"
              :column="colById.get(draft.fieldId)"
              :relation-options="relationSelectOptionsFor(draft.fieldId)"
              :relation-placeholder="relationPlaceholder(draft)"
              :assignee-options="assigneeCandidateSelectOptions"
              :assignee-load-error="assigneeLoadError"
              :translate="translate"
              @change="updateDraft(idx, $event)"
            />

            <!-- 值区可能折成多行（日期区间、多选项），删除钮固定在第一行控件的垂直中线上。 -->
            <span class="base-grid-toolbar__filter-remove">
              <IconButton
                size="xs"
                variant="ghost"
                tone="danger"
                :label="tGrid('base.grid.filter.removeAria')"
                data-filter-remove="true"
                @click="removeDraft(idx)"
              >
                <DeleteIcon />
              </IconButton>
            </span>
          </div>

          <PopoverText
            v-if="validationHintFor(draft)"
            kind="note"
            as="p"
            data-filter-row-hint="true"
          >
            {{ validationHintFor(draft) }}
          </PopoverText>
        </div>
      </div>
    </div>

    <template #footer>
      <BaseButton
        size="sm"
        variant="plain"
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
        variant="plain"
        tone="danger"
        data-filter-clear="true"
        @click="clearAllConditions"
      >
        {{ tGrid('base.grid.toolbar.clearAll') }}
      </BaseButton>
    </template>
  </BaseToolbarPanel>
</template>

<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import { SCHEDULED_TASK_HOURLY_INTERVALS } from '@app/schemas/scheduled-tasks';
import {
  BaseButton,
  CustomTextInput,
  MonthCalendar,
  PopoverFooter,
  PopoverList,
  PopoverRow,
  PopoverText,
  RecurrenceFields,
  TagChip,
  localDateTimeToDate,
} from '@linnya/renderer-ui';
import {
  AddIcon,
  CheckmarkIcon,
  LinkIcon,
  SearchIcon,
} from '@linnya/renderer-ui/icons';
import { errorToString } from '@linnya/foundation';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../../definitions/gridMessages';
import type {
  BaseGridAssigneeCandidate,
  BaseGridRelationCandidate,
  BaseGridRelationTargetTable,
  BaseGridTableSource,
} from '../../definitions/gridTypes';
import type { GridEditCommitReason, GridEditSession } from '../../functions/cellEditors';
import {
  listRelationTargetTables,
  type CreateLinkedRowRequestPayload,
} from '../../functions/gridLinkedRow';
import {
  actorIdentityKey,
  buildActorJsonValue,
  buildRelationJsonValue,
  buildScheduleValueFromRecurrenceDraft,
  extractRecurrenceDraft,
  formatCalendarDateFromDate,
  parseActorValue,
  parseRelationValue,
  type BaseRecurrenceDraft,
} from '../../functions/cellValueParsing';
import { useOptionHighlight } from '../../orchestration/useOptionHighlight';
import { actorIcon } from '../../functions/actorIcon';
import BaseGridImageEditor from './BaseGridImageEditor.vue';
import { FileLinksEditor } from '../../../fileLinks';

const props = withDefaults(
  defineProps<{
    session: GridEditSession;
    table: BaseGridTableSource;
    creatingLinkedRow?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    creatingLinkedRow: false,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  'update:draftValue': [value: JsonValue];
  'update:filterQuery': [value: string];
  commit: [reason: GridEditCommitReason];
  commitValue: [value: JsonValue, reason: GridEditCommitReason];
  createLinkedRow: [payload: CreateLinkedRowRequestPayload];
  cancel: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const searchInputRef = ref<{ focus: () => void } | null>(null);
const { highlightedIndex, optionListRef, moveHighlight, resetHighlight } = useOptionHighlight();

// ---------- 关系列搜索与合法目标表解析 ----------
const relationLoading = ref(false);
const relationCandidates = ref<readonly BaseGridRelationCandidate[]>([]);
// 已选标签的名字先取格子里宿主给的标题，再由每次搜索到的候选补充；
// 候选最多 50 条，只靠候选会让不在前 50 条里的已选目标显示成 ID。
const relationTitleCache = ref<Readonly<Record<string, BaseGridRelationCandidate>>>({});
const relationTargetTables = ref<readonly BaseGridRelationTargetTable[]>([]);
const relationTablesLoading = ref(false);
/** 读可新建记录的表失败时的原因；照实显示，不当成“没有表”悄悄隐藏新建入口。 */
const relationTablesError = ref<string | null>(null);
/** 候选读取失败时的原因：照实显示，不说成“没有匹配的目标记录”。负责人候选同理。 */
const relationCandidatesError = ref<string | null>(null);
const assigneeError = ref<string | null>(null);
let relationSearchGen = 0;
let relationTablesGen = 0;

const selectedRelationTargets = computed(
  () => parseRelationValue(props.session.draftValue)?.targets ?? []
);

const isRelationBusy = computed(() => props.session.submitting || props.creatingLinkedRow);

// 候选只来自宿主的关系搜索：表格的行数据源按当前视图读，拿它读目标表会被换回本表的筛选和容器。
const canSearchRelation = computed(() => Boolean(props.table.searchRelationTargets));

const canCreateLinkedRowOp = computed(() =>
  Boolean(!props.session.column?.readonly && props.table.source.operations?.createLinkedRow)
);

async function loadRelationTargetTables(): Promise<void> {
  if (props.session.columnType !== 'relation' || !canCreateLinkedRowOp.value) {
    relationTargetTables.value = [];
    relationTablesLoading.value = false;
    relationTablesError.value = null;
    return;
  }
  const myGen = ++relationTablesGen;
  relationTablesLoading.value = true;
  relationTablesError.value = null;
  try {
    // 目标表已删除时后端返回空列表，编辑器就不给“新建一行”；只有真出错才进 catch。
    const tables = await listRelationTargetTables(props.table, props.session.columnId);
    if (myGen !== relationTablesGen) return;
    relationTargetTables.value = tables;
  } catch (error) {
    if (myGen !== relationTablesGen) return;
    relationTargetTables.value = [];
    relationTablesError.value = tGrid('base.grid.relation.targetTablesFailed', {
      reason: errorToString(error),
    });
  } finally {
    if (myGen === relationTablesGen) relationTablesLoading.value = false;
  }
}

watch(
  () =>
    [
      props.session.columnType,
      props.table.containerId,
      props.session.columnId,
      canCreateLinkedRowOp.value,
    ] as const,
  ([type]) => {
    if (type === 'relation') {
      void loadRelationTargetTables();
    } else {
      relationTargetTables.value = [];
      relationTablesLoading.value = false;
      relationTablesError.value = null;
    }
  },
  { immediate: true }
);

const creatableRelationTitle = computed<string | null>(() => {
  if (props.session.columnType !== 'relation') return null;
  if (!canCreateLinkedRowOp.value) return null;
  if (relationLoading.value || relationTablesLoading.value) return null;
  if (relationTargetTables.value.length === 0) return null;
  if (relationCandidates.value.length > 0) return null;
  const trimmed = props.session.filterQuery.trim();
  return trimmed.length > 0 ? trimmed : null;
});

function formatCreateLinkedRowLabel(targetTable: BaseGridRelationTargetTable, title: string): string {
  if (props.creatingLinkedRow) {
    return tGrid('base.grid.relation.creatingLinkedRow', { title });
  }
  if (relationTargetTables.value.length > 1) {
    return tGrid('base.grid.relation.createLinkedRowInTable', {
      title,
      table: targetTable.name,
    });
  }
  return tGrid('base.grid.relation.createLinkedRow', { title });
}

function triggerCreateLinkedRow(targetTable: BaseGridRelationTargetTable): void {
  const title = creatableRelationTitle.value;
  if (!title || isRelationBusy.value) return;
  emit('createLinkedRow', { targetTableId: targetTable.id, title });
}

async function loadRelationCandidates(query: string): Promise<void> {
  const search = props.table.searchRelationTargets;
  if (props.session.columnType !== 'relation' || !search) return;
  const myGen = ++relationSearchGen;
  relationLoading.value = true;
  relationCandidatesError.value = null;
  try {
    const results = await search({
      containerId: props.table.containerId,
      columnId: props.session.columnId,
      targetTableId: props.session.column?.targetTableId,
      query,
      rowId: props.session.rowId,
    });
    if (myGen !== relationSearchGen) return;
    relationCandidates.value = results;
    const nextCache: Record<string, BaseGridRelationCandidate> = { ...relationTitleCache.value };
    for (const item of results) {
      nextCache[`${item.kind}:${item.id}`] = item;
    }
    relationTitleCache.value = nextCache;
    resetHighlight();
  } catch (error) {
    if (myGen !== relationSearchGen) return;
    relationCandidates.value = [];
    relationCandidatesError.value = tGrid('base.grid.relation.candidatesFailed', {
      reason: errorToString(error),
    });
  } finally {
    if (myGen === relationSearchGen) relationLoading.value = false;
  }
}

// 同一个编辑器可能接着编辑另一格，按会话带来的标题补进缓存，不只在挂载时取一次。
watch(
  () => props.session.initialRelationItems,
  items => {
    if (!items?.length) return;
    const next: Record<string, BaseGridRelationCandidate> = { ...relationTitleCache.value };
    for (const item of items) next[`${item.kind}:${item.id}`] = item;
    relationTitleCache.value = next;
  },
  { immediate: true }
);

watch(
  () => [props.session.columnType, props.session.filterQuery] as const,
  ([type, query]) => {
    if (type === 'relation') {
      void loadRelationCandidates(query);
    }
  },
  { immediate: true }
);

function isRelationTargetSelected(kind: 'record' | 'document', id: string): boolean {
  return selectedRelationTargets.value.some(t => t.kind === kind && t.id === id);
}

function toggleRelationTarget(candidate: BaseGridRelationCandidate): void {
  if (isRelationBusy.value) return;
  const current = selectedRelationTargets.value;
  const exists = current.some(t => t.kind === candidate.kind && t.id === candidate.id);
  const next = exists
    ? current.filter(t => !(t.kind === candidate.kind && t.id === candidate.id))
    : [...current, { kind: candidate.kind, id: candidate.id }];
  emit('update:draftValue', buildRelationJsonValue(next));
}

function removeRelationTarget(kind: 'record' | 'document', id: string): void {
  if (isRelationBusy.value) return;
  const next = selectedRelationTargets.value.filter(t => !(t.kind === kind && t.id === id));
  emit('update:draftValue', buildRelationJsonValue(next));
}

function onRelationKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return;
  const list = relationCandidates.value;
  const creatableTables = creatableRelationTitle.value ? relationTargetTables.value : [];
  const navigableCount = list.length > 0 ? list.length : creatableTables.length;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    moveHighlight(1, navigableCount);
    return;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    moveHighlight(-1, navigableCount);
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    if (event.metaKey || event.ctrlKey) {
      emit('commit', 'enter');
      return;
    }
    if (list.length > 0) {
      const target = list[highlightedIndex.value];
      if (target) toggleRelationTarget(target);
      return;
    }
    if (creatableTables.length > 0) {
      const targetTable = creatableTables[highlightedIndex.value] ?? creatableTables[0];
      if (targetTable) triggerCreateLinkedRow(targetTable);
      return;
    }
    emit('commit', 'enter');
    return;
  }
  if (event.key === 'Tab') {
    event.preventDefault();
    emit('commit', event.shiftKey ? 'shiftTab' : 'tab');
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('cancel');
  }
}

// ---------- 交给谁候选 ----------
const assigneeCandidates = ref<readonly BaseGridAssigneeCandidate[]>([]);
const assigneeFilter = ref('');

async function loadAssigneeCandidates(): Promise<void> {
  if (props.session.columnType !== 'assignee') return;
  if (props.table.listAssigneeCandidates) {
    assigneeError.value = null;
    try {
      assigneeCandidates.value = await props.table.listAssigneeCandidates(props.table.containerId);
    } catch (error) {
      assigneeCandidates.value = [];
      assigneeError.value = tGrid('base.grid.assignee.loadFailed', {
        reason: errorToString(error),
      });
    }
  } else {
    assigneeCandidates.value = [
      { actor: { kind: 'external' }, label: tGrid('base.grid.assignee.external') },
    ];
  }
  resetHighlight();
}

watch(
  () => props.session.columnType,
  type => {
    if (type === 'assignee') void loadAssigneeCandidates();
  },
  { immediate: true }
);

watch(assigneeFilter, resetHighlight);

const filteredAssignees = computed(() => {
  const q = assigneeFilter.value.trim().toLowerCase();
  if (!q) return assigneeCandidates.value;
  return assigneeCandidates.value.filter(
    c => c.label.toLowerCase().includes(q) || (c.subtitle?.toLowerCase().includes(q) ?? false)
  );
});

const currentActorKey = computed(() =>
  actorIdentityKey(parseActorValue(props.session.draftValue)?.actor ?? null)
);

function selectAssignee(candidate: BaseGridAssigneeCandidate, reason: GridEditCommitReason = 'enter'): void {
  if (props.session.submitting) return;
  emit('commitValue', buildActorJsonValue(candidate.actor), reason);
}

function onAssigneeKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return;
  const list = filteredAssignees.value;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    moveHighlight(1, list.length);
    return;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    moveHighlight(-1, list.length);
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    const target = list[highlightedIndex.value];
    if (target) selectAssignee(target, 'enter');
    return;
  }
  if (event.key === 'Tab') {
    event.preventDefault();
    emit('commit', event.shiftKey ? 'shiftTab' : 'tab');
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('cancel');
  }
}

// ---------- 周期列编辑器（复用 @linnya/renderer-ui 的 RecurrenceFields + MonthCalendar） ----------
const recurrenceDraft = ref<BaseRecurrenceDraft>(extractRecurrenceDraft(props.session.draftValue));

watch(
  () => props.session.draftValue,
  next => {
    if (props.session.columnType === 'recurrence') {
      recurrenceDraft.value = extractRecurrenceDraft(next);
    }
  }
);

const onceSelectedDate = computed(() =>
  localDateTimeToDate(recurrenceDraft.value.date, recurrenceDraft.value.time)
);

function onRecurrenceDraftChange(next: BaseRecurrenceDraft): void {
  recurrenceDraft.value = next;
  emit('update:draftValue', buildScheduleValueFromRecurrenceDraft(next));
}

function onOnceDateSelect(date: Date): void {
  onRecurrenceDraftChange({
    ...recurrenceDraft.value,
    date: formatCalendarDateFromDate(date),
  });
}

onMounted(() => {
  void nextTick(() => {
    if (props.session.columnType === 'relation' || props.session.columnType === 'assignee') {
      searchInputRef.value?.focus();
    }
  });
});
</script>

<template>
  <!-- 关系编辑器 -->
  <div
    v-if="session.columnType === 'relation'"
    class="base-grid__popover-body"
    data-editor-type="relation"
    @keydown="onRelationKeydown"
  >
    <!-- 点候选、移除已选都不抢走搜索框的焦点：键盘处理绑在弹层上，焦点掉到页面后方向键和 ⌘↩ 就失效了。 -->
    <div
      v-if="selectedRelationTargets.length > 0"
      class="base-grid__relation-selected"
      @mousedown.prevent
    >
      <TagChip
        v-for="target in selectedRelationTargets"
        :key="`${target.kind}:${target.id}`"
        :label="relationTitleCache[`${target.kind}:${target.id}`]?.title ?? target.id"
        closable
        @close="removeRelationTarget(target.kind, target.id)"
      />
    </div>

    <CustomTextInput
      control-class="base-table-text-control"
      ref="searchInputRef"
      type="search"
      size="compact"
      :model-value="session.filterQuery"
      :placeholder="tGrid('base.grid.relation.searchPlaceholder')"
      :aria-label="tGrid('base.grid.relation.searchPlaceholder')"
      :disabled="isRelationBusy || !canSearchRelation"
      data-relation-search="true"
      @update:model-value="emit('update:filterQuery', $event)"
    >
      <template #icon><SearchIcon /></template>
    </CustomTextInput>

    <PopoverText v-if="!canSearchRelation" kind="empty">
      {{ tGrid('base.grid.relation.unavailable') }}
    </PopoverText>
    <PopoverText v-else-if="relationLoading" kind="empty">
      {{ tGrid('base.grid.relation.loading') }}
    </PopoverText>
    <PopoverText
      v-else-if="relationCandidatesError"
      kind="note"
      as="p"
      class="base-grid__popover-error"
      role="alert"
    >
      {{ relationCandidatesError }}
    </PopoverText>
    <PopoverList
      v-else-if="relationCandidates.length === 0 && creatableRelationTitle"
      ref="optionListRef"
      class="base-grid__choice-scroll"
      role="listbox"
      data-linnya-scrollbar="small"
    >
      <PopoverRow
        v-for="(targetTable, index) in relationTargetTables"
        :key="targetTable.id"
        role="option"
        :label="formatCreateLinkedRowLabel(targetTable, creatableRelationTitle)"
        :highlighted="index === highlightedIndex"
        :disabled="isRelationBusy"
        aria-selected="false"
        :data-highlighted="index === highlightedIndex"
        data-relation-create-row="true"
        :data-relation-create-table-id="targetTable.id"
        @mousemove="highlightedIndex = index"
        @mousedown.prevent
        @click="triggerCreateLinkedRow(targetTable)"
      >
        <template #leading><AddIcon /></template>
      </PopoverRow>
    </PopoverList>
    <PopoverText v-else-if="relationCandidates.length === 0" kind="empty">
      {{ tGrid('base.grid.relation.empty') }}
    </PopoverText>
    <PopoverList
      v-else
      ref="optionListRef"
      class="base-grid__choice-scroll"
      role="listbox"
      aria-multiselectable="true"
      data-linnya-scrollbar="small"
    >
      <PopoverRow
        v-for="(candidate, index) in relationCandidates"
        :key="`${candidate.kind}:${candidate.id}`"
        role="option"
        :label="candidate.title"
        :highlighted="index === highlightedIndex"
        :selected="isRelationTargetSelected(candidate.kind, candidate.id)"
        :aria-selected="isRelationTargetSelected(candidate.kind, candidate.id) ? 'true' : 'false'"
        :data-highlighted="index === highlightedIndex"
        :data-relation-candidate-id="candidate.id"
        :data-in-trash="candidate.inTrash ? 'true' : undefined"
        @mousemove="highlightedIndex = index"
        @mousedown.prevent
        @click="toggleRelationTarget(candidate)"
      >
        <template #leading><LinkIcon /></template>
        <template
          v-if="candidate.inTrash || isRelationTargetSelected(candidate.kind, candidate.id)"
          #trailing
        >
          <span v-if="candidate.inTrash" class="base-grid__relation-trash-tag">
            {{ tGrid('base.grid.relation.inTrash') }}
          </span>
          <CheckmarkIcon
            v-if="isRelationTargetSelected(candidate.kind, candidate.id)"
            aria-hidden="true"
          />
        </template>
      </PopoverRow>
    </PopoverList>

    <PopoverText
      v-if="relationTablesError"
      kind="note"
      as="p"
      class="base-grid__popover-error"
      role="alert"
    >
      {{ relationTablesError }}
    </PopoverText>

    <PopoverFooter align="between" divided>
      <BaseButton
        variant="plain"
        size="sm"
        :disabled="isRelationBusy"
        @click="emit('commitValue', null, 'enter')"
      >
        {{ tGrid('base.grid.choice.clear') }}
      </BaseButton>
      <BaseButton
        variant="plain"
        tone="accent"
        size="sm"
        :disabled="isRelationBusy"
        data-popover-confirm="true"
        @click="emit('commit', 'enter')"
      >
        {{ tGrid('base.grid.action.done') }}
      </BaseButton>
    </PopoverFooter>
  </div>

  <!-- 交给谁编辑器 -->
  <div
    v-else-if="session.columnType === 'assignee'"
    class="base-grid__popover-body"
    data-editor-type="assignee"
    @keydown="onAssigneeKeydown"
  >
    <CustomTextInput
      control-class="base-table-text-control"
      ref="searchInputRef"
      type="search"
      size="compact"
      :model-value="assigneeFilter"
      :placeholder="tGrid('base.grid.assignee.searchPlaceholder')"
      :aria-label="tGrid('base.grid.assignee.searchPlaceholder')"
      :disabled="session.submitting"
      data-assignee-search="true"
      @update:model-value="assigneeFilter = $event"
    >
      <template #icon><SearchIcon /></template>
    </CustomTextInput>

    <PopoverText
      v-if="assigneeError"
      kind="note"
      as="p"
      class="base-grid__popover-error"
      role="alert"
    >
      {{ assigneeError }}
    </PopoverText>
    <PopoverText v-else-if="filteredAssignees.length === 0" kind="empty">
      {{ tGrid('base.grid.assignee.empty') }}
    </PopoverText>
    <PopoverList
      v-else
      ref="optionListRef"
      class="base-grid__choice-scroll"
      role="listbox"
      data-linnya-scrollbar="small"
    >
      <PopoverRow
        v-for="(candidate, index) in filteredAssignees"
        :key="actorIdentityKey(candidate.actor)"
        role="option"
        :label="candidate.label"
        :highlighted="index === highlightedIndex"
        :selected="actorIdentityKey(candidate.actor) === currentActorKey"
        :aria-selected="actorIdentityKey(candidate.actor) === currentActorKey ? 'true' : 'false'"
        :data-highlighted="index === highlightedIndex"
        :data-assignee-key="actorIdentityKey(candidate.actor)"
        @mousemove="highlightedIndex = index"
        @click="selectAssignee(candidate)"
      >
        <template #leading><component :is="actorIcon(candidate.actor.kind)" /></template>
        <template v-if="actorIdentityKey(candidate.actor) === currentActorKey" #trailing>
          <CheckmarkIcon aria-hidden="true" />
        </template>
      </PopoverRow>
    </PopoverList>

    <PopoverFooter align="between" divided>
      <BaseButton
        variant="plain"
        size="sm"
        :disabled="session.submitting"
        @click="emit('commitValue', null, 'enter')"
      >
        {{ tGrid('base.grid.assignee.clear') }}
      </BaseButton>
    </PopoverFooter>
  </div>

  <!-- 周期编辑器（复用 @linnya/renderer-ui 的 RecurrenceFields） -->
  <div
    v-else-if="session.columnType === 'recurrence'"
    class="base-grid__popover-body base-grid__popover-body--content"
    data-editor-type="recurrence"
  >
    <RecurrenceFields
      :model-value="recurrenceDraft"
      :hourly-intervals="SCHEDULED_TASK_HOURLY_INTERVALS"
      @update:model-value="onRecurrenceDraftChange"
    />

    <MonthCalendar
      v-if="recurrenceDraft.kind === 'once'"
      :model-value="onceSelectedDate"
      :selectable="true"
      @update:model-value="onOnceDateSelect"
    />

    <PopoverFooter align="between" divided>
      <BaseButton
        variant="plain"
        size="sm"
        :disabled="session.submitting"
        @click="emit('commitValue', { kind: 'schedule', schedule: null, nextAt: null }, 'enter')"
      >
        {{ tGrid('base.grid.choice.clear') }}
      </BaseButton>
      <BaseButton
        variant="plain"
        tone="accent"
        size="sm"
        :disabled="session.submitting"
        data-popover-confirm="true"
        @click="emit('commitValue', buildScheduleValueFromRecurrenceDraft(recurrenceDraft), 'enter')"
      >
        {{ tGrid('base.grid.action.done') }}
      </BaseButton>
    </PopoverFooter>
  </div>

  <!-- 图片编辑器（独立组件，支持空格加图、项目图库、切封面与移除） -->
  <BaseGridImageEditor
    v-else-if="session.columnType === 'image'"
    :session="session"
    :table="table"
    :translate="translate"
    @commit-value="(val, reason) => emit('commitValue', val, reason)"
  />

  <!-- 文件列：逐个列出文件与状态，选择文件 / 文件夹，可直接拖进来 -->
  <FileLinksEditor
    v-else-if="session.columnType === 'file'"
    :value="session.draftValue"
    :row-id="session.rowId"
    :column-id="session.columnId"
    :submitting="session.submitting"
    :translate="translate"
    @commit="val => emit('commitValue', val, 'enter')"
  />
</template>

<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import {
  BaseButton,
  CustomSelect,
  CustomTextInput,
  IconButton,
  NavList,
  NavListItem,
  TagChip,
  TimePicker,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import {
  CheckmarkIcon,
  DeleteIcon,
  DocumentPersonIcon,
  ImageIcon,
  LinkIcon,
} from '@linnya/renderer-ui/icons';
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
  BaseGridTableSource,
} from '../../definitions/gridTypes';
import type { GridEditCommitReason, GridEditSession } from '../../functions/cellEditors';
import {
  actorIdentityKey,
  buildActorJsonValue,
  buildRelationJsonValue,
  buildScheduleJsonValue,
  extractScheduleDraft,
  parseActorValue,
  parseAssetsValue,
  parseRelationValue,
  removeAssetFromValue,
  selectAssetInValue,
  type EditableRecurrenceMode,
  type ParsedScheduleDraft,
} from '../../functions/cellValueParsing';

const WEEKDAY_NUMBERS = [1, 2, 3, 4, 5, 6, 7] as const;

const props = withDefaults(
  defineProps<{
    session: GridEditSession;
    table: BaseGridTableSource;
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  'update:draftValue': [value: JsonValue];
  'update:filterQuery': [value: string];
  commit: [reason: GridEditCommitReason];
  commitValue: [value: JsonValue, reason: GridEditCommitReason];
  cancel: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const searchInputRef = ref<{ focus: () => void } | null>(null);
const highlightedIndex = ref(0);

// ---------- 关系列搜索 ----------
const relationLoading = ref(false);
const relationCandidates = ref<readonly BaseGridRelationCandidate[]>([]);
const relationTitleCache = ref<Readonly<Record<string, BaseGridRelationCandidate>>>({});
let relationSearchGen = 0;

const selectedRelationTargets = computed(
  () => parseRelationValue(props.session.draftValue)?.targets ?? []
);

const canSearchRelation = computed(() =>
  Boolean(props.table.searchRelationTargets || props.session.column?.targetTableId)
);

async function loadRelationCandidates(query: string): Promise<void> {
  if (props.session.columnType !== 'relation') return;
  const myGen = ++relationSearchGen;
  relationLoading.value = true;
  try {
    let results: readonly BaseGridRelationCandidate[] = [];
    if (props.table.searchRelationTargets) {
      results = await props.table.searchRelationTargets({
        containerId: props.table.containerId,
        columnId: props.session.columnId,
        targetTableId: props.session.column?.targetTableId,
        query,
      });
    } else if (props.session.column?.targetTableId) {
      // 未提供专用搜索回调时，回退从同一数据源读取目标表前 50 行标题做筛选。
      const page = await props.table.source.readWindow({
        containerId: props.session.column.targetTableId,
        sorts: [],
        columnIds: [props.table.columnIds[0] ?? 'c0'],
        window: { kind: 'range', start: 0, limit: 50 },
      });
      const folded = query.trim().toLowerCase();
      results = page.rows
        .map(row => {
          const firstVal = Object.values(row.cells)[0];
          const title =
            typeof firstVal === 'string' && firstVal.trim().length > 0 ? firstVal : row.rowId;
          return { kind: 'record' as const, id: row.rowId, title };
        })
        .filter(item => !folded || item.title.toLowerCase().includes(folded));
    }
    if (myGen !== relationSearchGen) return;
    relationCandidates.value = results;
    const nextCache: Record<string, BaseGridRelationCandidate> = { ...relationTitleCache.value };
    for (const item of results) {
      nextCache[`${item.kind}:${item.id}`] = item;
    }
    relationTitleCache.value = nextCache;
    highlightedIndex.value = 0;
  } finally {
    if (myGen === relationSearchGen) relationLoading.value = false;
  }
}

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
  if (props.session.submitting) return;
  const current = selectedRelationTargets.value;
  const exists = current.some(t => t.kind === candidate.kind && t.id === candidate.id);
  const next = exists
    ? current.filter(t => !(t.kind === candidate.kind && t.id === candidate.id))
    : [...current, { kind: candidate.kind, id: candidate.id }];
  emit('update:draftValue', buildRelationJsonValue(next));
}

function removeRelationTarget(kind: 'record' | 'document', id: string): void {
  const next = selectedRelationTargets.value.filter(t => !(t.kind === kind && t.id === id));
  emit('update:draftValue', buildRelationJsonValue(next));
}

function onRelationKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return;
  const list = relationCandidates.value;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (list.length > 0) highlightedIndex.value = (highlightedIndex.value + 1) % list.length;
    return;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    if (list.length > 0) {
      highlightedIndex.value = (highlightedIndex.value - 1 + list.length) % list.length;
    }
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    if (event.metaKey || event.ctrlKey || list.length === 0) {
      emit('commit', 'enter');
      return;
    }
    const target = list[highlightedIndex.value];
    if (target) toggleRelationTarget(target);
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
    assigneeCandidates.value = await props.table.listAssigneeCandidates(props.table.containerId);
  } else {
    assigneeCandidates.value = [
      { actor: { kind: 'external' }, label: tGrid('base.grid.assignee.external') },
    ];
  }
  highlightedIndex.value = 0;
}

watch(
  () => props.session.columnType,
  type => {
    if (type === 'assignee') void loadAssigneeCandidates();
  },
  { immediate: true }
);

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
    if (list.length > 0) highlightedIndex.value = (highlightedIndex.value + 1) % list.length;
    return;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    if (list.length > 0) {
      highlightedIndex.value = (highlightedIndex.value - 1 + list.length) % list.length;
    }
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

// ---------- 周期列编辑器 ----------
const scheduleDraft = ref<ParsedScheduleDraft>(extractScheduleDraft(props.session.draftValue));

watch(
  () => props.session.draftValue,
  next => {
    if (props.session.columnType === 'recurrence') {
      scheduleDraft.value = extractScheduleDraft(next);
    }
  }
);

const recurrenceModeOptions = computed<readonly CustomSelectOption<EditableRecurrenceMode>[]>(() => [
  { value: 'none', text: tGrid('base.grid.recurrence.none') },
  { value: 'daily', text: tGrid('base.grid.recurrence.daily') },
  { value: 'weekdays', text: tGrid('base.grid.recurrence.weekdays') },
  { value: 'weekly', text: tGrid('base.grid.recurrence.weekly') },
  { value: 'monthly', text: tGrid('base.grid.recurrence.monthly') },
]);

const monthDayOptions = computed<readonly CustomSelectOption<string>[]>(() => [
  ...Array.from({ length: 28 }, (_, i) => ({
    value: String(i + 1),
    text: tGrid('base.grid.recurrence.monthDayItem', { day: i + 1 }),
  })),
  { value: 'last', text: tGrid('base.grid.recurrence.lastDay') },
]);

const scheduleTimeAsDate = computed(() => {
  const [hh, mm] = scheduleDraft.value.time.split(':').map(Number);
  const d = new Date();
  d.setHours(Number.isFinite(hh) ? hh : 9, Number.isFinite(mm) ? mm : 0, 0, 0);
  return d;
});

function updateScheduleDraft(patch: Partial<ParsedScheduleDraft>): void {
  const next: ParsedScheduleDraft = { ...scheduleDraft.value, ...patch };
  scheduleDraft.value = next;
  emit('update:draftValue', buildScheduleJsonValue(next));
}

function toggleWeekday(day: number): void {
  const existing = scheduleDraft.value.weekdays;
  const next = existing.includes(day)
    ? existing.length > 1
      ? existing.filter(d => d !== day)
      : existing
    : [...existing, day].sort((a, b) => a - b);
  updateScheduleDraft({ weekdays: next });
}

function onScheduleTimeUpdate(nextDate: Date | null): void {
  if (!nextDate) return;
  const hh = String(nextDate.getHours()).padStart(2, '0');
  const mm = String(nextDate.getMinutes()).padStart(2, '0');
  updateScheduleDraft({ time: `${hh}:${mm}` });
}

function onMonthDaySelect(raw: string): void {
  updateScheduleDraft({ monthDay: raw === 'last' ? 'last' : Number(raw) });
}

function weekdayLabel(day: (typeof WEEKDAY_NUMBERS)[number]): string {
  const key: GridMessageKey = `base.grid.recurrence.weekday.${day}`;
  return tGrid(key);
}

// ---------- 图片列（显示、切封面与移除，本轮不含上传入口） ----------
const parsedAssets = computed(() => parseAssetsValue(props.session.draftValue));

function handleRemoveAsset(assetId: string): void {
  if (props.session.submitting) return;
  const next = removeAssetFromValue(parsedAssets.value, assetId);
  emit('commitValue', next, 'enter');
}

function handleSelectCoverAsset(assetId: string): void {
  if (props.session.submitting) return;
  const next = selectAssetInValue(parsedAssets.value, assetId);
  if (next !== null) emit('commitValue', next, 'enter');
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
    <div v-if="selectedRelationTargets.length > 0" class="base-grid__relation-selected">
      <TagChip
        v-for="target in selectedRelationTargets"
        :key="`${target.kind}:${target.id}`"
        :label="relationTitleCache[`${target.kind}:${target.id}`]?.title ?? target.id"
        closable
        @close="removeRelationTarget(target.kind, target.id)"
      />
    </div>

    <CustomTextInput
      ref="searchInputRef"
      size="compact"
      :model-value="session.filterQuery"
      :placeholder="tGrid('base.grid.relation.searchPlaceholder')"
      :disabled="session.submitting || !canSearchRelation"
      data-relation-search="true"
      @update:model-value="emit('update:filterQuery', $event)"
    />

    <div v-if="!canSearchRelation" class="base-grid__popover-empty">
      {{ tGrid('base.grid.relation.unavailable') }}
    </div>
    <div v-else-if="relationLoading" class="base-grid__popover-empty">
      {{ tGrid('base.grid.relation.loading') }}
    </div>
    <div v-else-if="relationCandidates.length === 0" class="base-grid__popover-empty">
      {{ tGrid('base.grid.relation.empty') }}
    </div>
    <div v-else class="base-grid__choice-scroll" data-linnya-scrollbar="small">
      <NavList role="listbox" aria-multiselectable="true">
        <NavListItem
          v-for="(candidate, index) in relationCandidates"
          :key="`${candidate.kind}:${candidate.id}`"
          role="option"
          :selected="index === highlightedIndex"
          :aria-selected="isRelationTargetSelected(candidate.kind, candidate.id) ? 'true' : 'false'"
          :data-relation-candidate-id="candidate.id"
          :data-in-trash="candidate.inTrash ? 'true' : undefined"
          @mouseenter="highlightedIndex = index"
          @click="toggleRelationTarget(candidate)"
        >
          <template #icon>
            <LinkIcon />
          </template>
          <span class="base-grid__relation-option-label">
            <span>{{ candidate.title }}</span>
            <span v-if="candidate.inTrash" class="base-grid__relation-trash-tag">
              {{ tGrid('base.grid.relation.inTrash') }}
            </span>
          </span>
          <template #trailing>
            <CheckmarkIcon v-if="isRelationTargetSelected(candidate.kind, candidate.id)" />
          </template>
        </NavListItem>
      </NavList>
    </div>

    <div class="base-grid__popover-footer">
      <BaseButton
        variant="ghost"
        size="sm"
        :disabled="session.submitting"
        @click="emit('commitValue', null, 'enter')"
      >
        {{ tGrid('base.grid.choice.clear') }}
      </BaseButton>
      <BaseButton
        variant="primary"
        size="sm"
        :disabled="session.submitting"
        data-popover-confirm="true"
        @click="emit('commit', 'enter')"
      >
        {{ tGrid('base.grid.action.confirm') }}
      </BaseButton>
    </div>
  </div>

  <!-- 交给谁编辑器 -->
  <div
    v-else-if="session.columnType === 'assignee'"
    class="base-grid__popover-body"
    data-editor-type="assignee"
    @keydown="onAssigneeKeydown"
  >
    <CustomTextInput
      ref="searchInputRef"
      size="compact"
      :model-value="assigneeFilter"
      :placeholder="tGrid('base.grid.assignee.searchPlaceholder')"
      :disabled="session.submitting"
      data-assignee-search="true"
      @update:model-value="assigneeFilter = $event"
    />

    <div v-if="filteredAssignees.length === 0" class="base-grid__popover-empty">
      {{ tGrid('base.grid.assignee.empty') }}
    </div>
    <div v-else class="base-grid__choice-scroll" data-linnya-scrollbar="small">
      <NavList role="listbox">
        <NavListItem
          v-for="(candidate, index) in filteredAssignees"
          :key="actorIdentityKey(candidate.actor)"
          role="option"
          :selected="index === highlightedIndex"
          :aria-selected="actorIdentityKey(candidate.actor) === currentActorKey ? 'true' : 'false'"
          :data-assignee-key="actorIdentityKey(candidate.actor)"
          @mouseenter="highlightedIndex = index"
          @click="selectAssignee(candidate)"
        >
          <template #icon>
            <DocumentPersonIcon />
          </template>
          {{ candidate.label }}
          <template #trailing>
            <CheckmarkIcon v-if="actorIdentityKey(candidate.actor) === currentActorKey" />
          </template>
        </NavListItem>
      </NavList>
    </div>

    <div class="base-grid__popover-footer">
      <BaseButton
        variant="ghost"
        size="sm"
        :disabled="session.submitting"
        @click="emit('commitValue', null, 'enter')"
      >
        {{ tGrid('base.grid.assignee.clear') }}
      </BaseButton>
    </div>
  </div>

  <!-- 周期编辑器 -->
  <div
    v-else-if="session.columnType === 'recurrence'"
    class="base-grid__popover-body"
    data-editor-type="recurrence"
  >
    <div class="base-grid__recurrence-row">
      <span class="base-grid__recurrence-label">{{ tGrid('base.grid.recurrence.modeLabel') }}</span>
      <CustomSelect
        :model-value="scheduleDraft.mode"
        :options="recurrenceModeOptions"
        :disabled="session.submitting"
        use-portal-to-body
        @update:model-value="updateScheduleDraft({ mode: $event })"
      />
    </div>

    <div v-if="scheduleDraft.mode === 'weekly'" class="base-grid__recurrence-section">
      <span class="base-grid__recurrence-label">
        {{ tGrid('base.grid.recurrence.weekdaysLabel') }}
      </span>
      <div class="base-grid__weekday-group">
        <BaseButton
          v-for="day in WEEKDAY_NUMBERS"
          :key="day"
          size="sm"
          :variant="scheduleDraft.weekdays.includes(day) ? 'primary' : 'secondary'"
          :disabled="session.submitting"
          :data-weekday="day"
          @click="toggleWeekday(day)"
        >
          {{ weekdayLabel(day) }}
        </BaseButton>
      </div>
    </div>

    <div v-if="scheduleDraft.mode === 'monthly'" class="base-grid__recurrence-row">
      <span class="base-grid__recurrence-label">
        {{ tGrid('base.grid.recurrence.monthDayLabel') }}
      </span>
      <CustomSelect
        :model-value="String(scheduleDraft.monthDay)"
        :options="monthDayOptions"
        :disabled="session.submitting"
        use-portal-to-body
        @update:model-value="onMonthDaySelect"
      />
    </div>

    <div v-if="scheduleDraft.mode !== 'none'" class="base-grid__recurrence-row">
      <span class="base-grid__recurrence-label">{{ tGrid('base.grid.recurrence.timeLabel') }}</span>
      <TimePicker
        :model-value="scheduleTimeAsDate"
        :aria-label="tGrid('base.grid.recurrence.timeLabel')"
        @update:model-value="onScheduleTimeUpdate"
      />
    </div>

    <div class="base-grid__popover-footer">
      <BaseButton
        variant="ghost"
        size="sm"
        :disabled="session.submitting"
        @click="emit('commitValue', null, 'enter')"
      >
        {{ tGrid('base.grid.choice.clear') }}
      </BaseButton>
      <BaseButton
        variant="primary"
        size="sm"
        :disabled="session.submitting"
        data-popover-confirm="true"
        @click="emit('commitValue', buildScheduleJsonValue(scheduleDraft), 'enter')"
      >
        {{ tGrid('base.grid.action.confirm') }}
      </BaseButton>
    </div>
  </div>

  <!-- 图片编辑器（本轮只做缩略图展示、切封面与移除，不含上传入口） -->
  <div
    v-else-if="session.columnType === 'image'"
    class="base-grid__popover-body"
    data-editor-type="image"
  >
    <div v-if="!parsedAssets || parsedAssets.assetIds.length === 0" class="base-grid__popover-empty">
      {{ tGrid('base.grid.image.empty') }}
    </div>
    <div v-else class="base-grid__image-popover-list">
      <div
        v-for="assetId in parsedAssets.assetIds"
        :key="assetId"
        class="base-grid__image-popover-item"
        :data-image-item-id="assetId"
      >
        <span class="base-grid__thumb base-grid__thumb--lg">
          <img
            v-if="table.resolveAssetUrl?.(assetId)"
            class="base-grid__thumb-img"
            :src="table.resolveAssetUrl?.(assetId) ?? ''"
            :alt="tGrid('base.grid.image.thumbnailAlt', { id: assetId })"
          />
          <ImageIcon v-else class="base-grid__thumb-fallback" />
        </span>
        <span class="base-grid__image-popover-id">{{ assetId }}</span>
        <BaseButton
          size="sm"
          :variant="parsedAssets.selectedAssetId === assetId ? 'secondary' : 'ghost'"
          :disabled="session.submitting || parsedAssets.selectedAssetId === assetId"
          @click="handleSelectCoverAsset(assetId)"
        >
          {{
            parsedAssets.selectedAssetId === assetId
              ? tGrid('base.grid.image.selected')
              : tGrid('base.grid.image.setSelected')
          }}
        </BaseButton>
        <IconButton
          size="xs"
          variant="ghost"
          tone="danger"
          :disabled="session.submitting"
          :label="tGrid('base.grid.image.removeAria', { id: assetId })"
          :data-image-remove="assetId"
          @click="handleRemoveAsset(assetId)"
        >
          <DeleteIcon />
        </IconButton>
      </div>
    </div>
  </div>
</template>

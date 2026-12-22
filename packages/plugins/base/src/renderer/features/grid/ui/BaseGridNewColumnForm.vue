<script setup lang="ts">
import { CustomCheckbox, CustomTextInput, CustomTextarea, TagChip } from '@linnya/renderer-ui';
import {
  type BaseColumnFormat,
  type BaseColumnOptionInput,
  type BaseColumnPlacement,
  type BaseColumnTypeId,
  type BaseTaskColumnType,
} from '@plugin/base/shared';
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import {
  createDefaultStatusOptionDrafts,
  isOptionEditableColumnType,
  listColumnTypeGroups,
  normalizeEditableColumnOptions,
  pickNextOptionColor,
  type EditableColumnOptionDraft,
  type GridOptionCategory,
  type GridOptionColor,
} from '../functions/gridColumnMenu';
import { systemColumnHintKey } from '../functions/systemColumns';
import { columnFormatOf, isDisplaySettingsColumnType } from '../functions/columnFormat';
import { resolveOptionColorTokens } from '../functions/cellValueParsing';
import {
  TASK_COLUMN_ORDER,
  TASK_COMPANION_DEFAULTS,
  columnKindTarget,
  defaultTaskColumnOptions,
  isTaskColumnType,
  listTaskColumnChoices,
  taskColumnDescription,
  taskColumnLabel,
  type GridColumnKind,
} from '../functions/taskColumns';
import BaseGridColumnTypeSelect from './BaseGridColumnTypeSelect.vue';
import BaseGridDisplayTypeSettings from './BaseGridDisplayTypeSettings.vue';
import BaseGridRelationTargetSelect from './BaseGridRelationTargetSelect.vue';

export interface BaseGridCreateColumnSubmitPayload {
  readonly name: string;
  readonly type: BaseColumnTypeId;
  /** 选的是任务列时的种类；显示类型和任务用途由提交方按它展开。 */
  readonly taskType?: BaseTaskColumnType;
  /** 第一次添加任务状态时一起建的任务列，走批量建列一次完成。 */
  readonly companions?: readonly BaseTaskColumnType[];
  readonly options?: readonly BaseColumnOptionInput[];
  /** 关系列目标选择器的取值：表 ID 或 RELATION_ANY_TARGET，由提交方用 relationTargetRequest 换成请求。 */
  readonly targetTableId?: string;
  /** 货币、百分比、评分、自动编号的显示设置；自动编号的前缀和位数要在建列时定，存量行按它编号。 */
  readonly settings?: BaseColumnFormat;
  readonly allowSimilar: boolean;
}

export interface BaseGridNewColumnPlacement {
  readonly anchorColumnId: string;
  readonly anchorColumnLabel: string;
  readonly side: 'left' | 'right';
}

export interface BaseGridAddColumnRequest {
  readonly anchorEl: HTMLElement;
  readonly placement?: BaseGridNewColumnPlacement;
  readonly fromHeader?: boolean;
}

export interface BaseGridNewColumnSubmitPayload extends BaseGridCreateColumnSubmitPayload {
  readonly placement?: BaseColumnPlacement;
}

const props = withDefaults(
  defineProps<{
    visible: boolean;
    placement?: BaseGridNewColumnPlacement | null;
    busy?: boolean;
    error?: string | null;
    similarName?: string | null;
    relationTables?: readonly { readonly id: string; readonly name: string }[];
    defaultTargetTableId?: string;
    initialType?: BaseColumnTypeId;
    /** 本表已有的任务列（种类 → 列名），类型菜单据此置灰。 */
    taskHolders?: ReadonlyMap<BaseTaskColumnType, string>;
    /** 表里已有记录（按整张表，不套视图筛选）。选任务状态后由宿主数出来再传入。 */
    hasRecords?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    placement: null,
    busy: false,
    error: null,
    similarName: null,
    relationTables: () => [],
    defaultTargetTableId: '',
    initialType: 'text',
    taskHolders: () => new Map(),
    hasRecords: false,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  'update:type': [type: BaseColumnTypeId];
  /** 宿主据此在选中任务状态时数表里有没有记录。 */
  'update:taskType': [taskType: BaseTaskColumnType | null];
  submit: [payload: BaseGridNewColumnSubmitPayload];
  layoutChange: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const nameHostRef = ref<HTMLElement | null>(null);

const name = ref('');
const type = ref<BaseColumnTypeId>(props.initialType);
const optionsText = ref('');
const autoFilledStatusOptions = shallowRef(false);
const targetTableId = ref(props.defaultTargetTableId);
const typeSettings = ref<BaseColumnFormat>({});
const localError = ref<string | null>(null);
const taskType = ref<BaseTaskColumnType | null>(null);
/** 按任务列种类自动填的列名；人改过名就不再跟着换。 */
const autoName = ref('');
const companions = ref<BaseTaskColumnType[]>([]);

const selectValue = computed<GridColumnKind>(() => taskType.value ?? type.value);
const taskChoices = computed(() => listTaskColumnChoices(props.translate, props.taskHolders, 'create'));
const showCompanions = computed(
  () => taskType.value === 'task_status' && !props.taskHolders.has('task_status')
);
const companionChoices = computed(() =>
  TASK_COLUMN_ORDER.filter(kind => kind !== 'task_status' && !props.taskHolders.has(kind)).map(kind => ({
    kind,
    label: taskColumnLabel(props.translate, kind),
    description: taskColumnDescription(props.translate, kind),
  }))
);
const taskDescription = computed(() =>
  taskType.value ? taskColumnDescription(props.translate, taskType.value) : ''
);
const showNoStatusHint = computed(
  () => taskType.value !== null && taskType.value !== 'task_status' && !props.taskHolders.has('task_status')
);
/** 一起建多列时按钮写明列数；只建一列时由弹层用原来的文字。 */
const submitLabel = computed(() =>
  showCompanions.value && companions.value.length > 0
    ? tGrid('base.grid.taskColumn.createCount', { count: companions.value.length + 1 })
    : null
);
/** 任务状态和验收的选项由默认值给出，建好后在列设置里改；优先级照常用文本框，预填默认的四档。 */
const showOptionsText = computed(
  () => isChoiceColumnType.value && taskType.value !== 'task_status' && taskType.value !== 'task_acceptance'
);
const acceptanceOptions = computed(() =>
  (defaultTaskColumnOptions(props.translate, 'task_acceptance') ?? []).map(option => ({
    name: option.name,
    background: resolveOptionColorTokens(option.color ?? undefined).bg,
  }))
);

const isChoiceColumnType = computed(() => isOptionEditableColumnType(type.value));

function defaultStatusOptionsLines(): string {
  return createDefaultStatusOptionDrafts(props.translate)
    .map(draft => draft.name)
    .join('\n');
}

function inferStatusCategory(
  label: string,
  index: number,
  total: number
): GridOptionCategory {
  const lower = label.trim().toLowerCase();
  if (lower.includes('取消') || lower.includes('cancel')) return 'canceled';
  if (lower.includes('完成') || lower.includes('done') || lower.includes('closed')) return 'done';
  if (lower.includes('审核') || lower.includes('确认') || lower.includes('review')) return 'review';
  if (lower.includes('进行') || lower.includes('doing') || lower.includes('progress')) return 'doing';
  if (lower.includes('待办') || lower.includes('todo') || lower.includes('open')) return 'todo';
  if (index === 0) return 'todo';
  if (index === total - 1 && total >= 2) return 'done';
  return 'doing';
}

const insertHintText = computed(() => {
  if (!props.placement) return '';
  return tGrid(
    props.placement.side === 'left'
      ? 'base.grid.column.insertLeftHint'
      : 'base.grid.column.insertRightHint',
    { column: props.placement.anchorColumnLabel }
  );
});

const typeGroups = computed(() => listColumnTypeGroups(props.translate));
const systemHintKey = computed(() => systemColumnHintKey(type.value));

const displayError = computed(() => localError.value ?? (props.error || null));
const canSubmit = computed(() => Boolean(name.value.trim()) && !props.busy);
const confirmSimilar = computed(
  () => Boolean(props.similarName && props.similarName === name.value.trim())
);

function resetState(): void {
  name.value = '';
  type.value = props.initialType;
  if (props.initialType === 'status') {
    optionsText.value = defaultStatusOptionsLines();
    autoFilledStatusOptions.value = true;
  } else {
    optionsText.value = '';
    autoFilledStatusOptions.value = false;
  }
  targetTableId.value = props.defaultTargetTableId;
  typeSettings.value = {};
  localError.value = null;
  taskType.value = null;
  autoName.value = '';
  companions.value = [];
}

function focusName(): void {
  const input = nameHostRef.value?.querySelector<HTMLInputElement>('input');
  input?.focus({ preventScroll: true });
}

watch(
  [() => props.visible, () => props.placement],
  ([visible]) => {
    if (!visible) return;
    resetState();
    void nextTick(() => {
      emit('layoutChange');
      focusName();
    });
  },
  { immediate: true }
);

function selectColumnType(kind: GridColumnKind): void {
  if (props.busy) return;
  const nextType = columnKindTarget(kind).type;
  const nextTask = isTaskColumnType(kind) ? kind : null;
  if (!name.value.trim() || name.value === autoName.value) {
    const suggested = nextTask ? taskColumnLabel(props.translate, nextTask) : '';
    name.value = suggested;
    autoName.value = suggested;
  }
  const taskChanged = nextTask !== taskType.value;
  taskType.value = nextTask;
  if (taskChanged) {
    emit('update:taskType', nextTask);
    companions.value =
      nextTask === 'task_status' && !props.taskHolders.has('task_status')
        ? TASK_COMPANION_DEFAULTS.filter(companion => !props.taskHolders.has(companion))
        : [];
    if (nextTask === 'task_priority') {
      optionsText.value = (defaultTaskColumnOptions(props.translate, nextTask) ?? [])
        .map(option => option.name)
        .join('\n');
      autoFilledStatusOptions.value = true;
    } else if (autoFilledStatusOptions.value) {
      optionsText.value = '';
      autoFilledStatusOptions.value = false;
    }
  }
  const changed = nextType !== type.value;
  type.value = nextType;
  // 不同类型的设置互不通用（货币的小数位与百分比的不是一回事），换类型就从头设。
  if (changed) typeSettings.value = {};
  if (nextTask) {
    // 任务列的默认选项在上面按种类处理，不走普通状态列的预填。
  } else if (nextType === 'status') {
    if (!optionsText.value.trim()) {
      optionsText.value = defaultStatusOptionsLines();
      autoFilledStatusOptions.value = true;
    }
  } else if (nextType === 'select' || nextType === 'multi_select') {
    if (autoFilledStatusOptions.value) {
      optionsText.value = '';
      autoFilledStatusOptions.value = false;
    }
  }
  localError.value = null;
  if (changed) {
    emit('update:type', nextType);
  }
  // 换类型会增减下方的选项、关联表等输入，弹层要按新高度重新摆放。
  void nextTick(() => emit('layoutChange'));
}

function setCompanions(value: boolean | readonly (string | number | boolean)[]): void {
  if (typeof value === 'boolean') return;
  companions.value = value.filter((kind): kind is BaseTaskColumnType => typeof kind === 'string' && isTaskColumnType(kind));
}

function handleOptionsInput(nextValue: string): void {
  optionsText.value = nextValue;
  autoFilledStatusOptions.value = false;
  localError.value = null;
}

function handleOptionsKeydown(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    handleSubmit();
  }
}

function handleNameKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.isComposing) return;
  event.preventDefault();
  handleSubmit();
}

function handleSubmit(): void {
  if (props.busy) return;
  const trimmedName = name.value.trim();
  if (!trimmedName) return;

  let resolvedOptions: BaseGridCreateColumnSubmitPayload['options'];
  if (showOptionsText.value) {
    const lines = optionsText.value
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      localError.value = tGrid('base.grid.column.createOptionsRequired');
      return;
    }
    // 优先级等任务列预填了默认选项：保留下来的默认名沿用默认颜色，其余按顺序取色。
    const defaultColors = new Map(
      (taskType.value ? (defaultTaskColumnOptions(props.translate, taskType.value) ?? []) : []).map(
        option => [option.name, option.color ?? null] as const
      )
    );
    const usedColors: GridOptionColor[] = [];
    const drafts: EditableColumnOptionDraft[] = lines.map((line, index) => {
      const color = defaultColors.get(line) ?? pickNextOptionColor(usedColors);
      usedColors.push(color);
      return {
        key: `new_opt_${index}`,
        name: line,
        category:
          type.value === 'status' ? inferStatusCategory(line, index, lines.length) : '',
        color,
      };
    });
    const normalized = normalizeEditableColumnOptions(drafts, props.translate);
    if (!normalized.ok) {
      localError.value = normalized.message;
      return;
    }
    resolvedOptions = normalized.options;
  }

  localError.value = null;
  const settings = isDisplaySettingsColumnType(type.value)
    ? columnFormatOf(type.value, typeSettings.value)
    : {};
  emit('submit', {
    name: trimmedName,
    type: type.value,
    ...(taskType.value ? { taskType: taskType.value } : {}),
    ...(showCompanions.value && companions.value.length > 0
      ? { companions: TASK_COLUMN_ORDER.filter(kind => companions.value.includes(kind)) }
      : {}),
    ...(resolvedOptions ? { options: resolvedOptions } : {}),
    ...(Object.keys(settings).length > 0 ? { settings } : {}),
    ...(type.value === 'relation' && !taskType.value && targetTableId.value
      ? { targetTableId: targetTableId.value }
      : {}),
    allowSimilar: confirmSimilar.value,
    ...(props.placement
      ? {
          placement: {
            anchorColumnId: props.placement.anchorColumnId,
            side: props.placement.side,
          },
        }
      : {}),
  });
}

defineExpose({
  submitLabel,
  canSubmit,
  confirmSimilar,
  focusName,
  resetState,
  submit: handleSubmit,
});
</script>

<template>
  <p
    v-if="insertHintText"
    class="base-grid__new-col-hint"
    data-new-col-insert-hint="true"
  >
    {{ insertHintText }}
  </p>

  <div ref="nameHostRef" class="base-grid__new-col-name">
    <CustomTextInput
      control-class="base-table-text-control"
      :model-value="name"
      :placeholder="tGrid('base.grid.column.createNameLabel')"
      :aria-label="tGrid('base.grid.column.createNameLabel')"
      :disabled="busy"
      data-create-col-name="true"
      @update:model-value="name = $event"
      @keydown="handleNameKeydown"
    />
  </div>

  <BaseGridColumnTypeSelect
    :model-value="selectValue"
    :groups="typeGroups"
    :task-choices="taskChoices"
    :task-group-label="tGrid('base.grid.taskColumn.group')"
    :label="tGrid('base.grid.column.createTypeLabel')"
    :search-placeholder="tGrid('base.grid.column.typeSearchPlaceholder')"
    :disabled="busy"
    data-new-col-type="true"
    @update:model-value="selectColumnType"
  />

  <template v-if="taskType">
    <p class="base-grid__new-col-hint" data-new-col-task-hint="true">{{ taskDescription }}</p>
    <p v-if="taskType === 'task_status'" class="base-grid__new-col-hint" data-new-col-status-defaults="true">
      {{ tGrid('base.grid.taskColumn.statusDefaults') }}
    </p>
    <!-- 旧记录不自动填成待办，否则 Agent 会马上能领取全部旧记录；这里说明要怎样才能领取。 -->
    <p
      v-if="showCompanions && hasRecords"
      class="base-grid__new-col-hint"
      data-new-col-existing-records="true"
    >
      {{ tGrid('base.grid.taskColumn.existingRecords') }}
    </p>
    <p v-if="showNoStatusHint" class="base-grid__new-col-hint" data-new-col-no-status="true">
      {{ tGrid('base.grid.taskColumn.noStatus') }}
    </p>
    <div v-if="taskType === 'task_acceptance'" class="base-grid__new-col-fixed-options" data-new-col-acceptance="true">
      <TagChip
        v-for="option in acceptanceOptions"
        :key="option.name"
        :label="option.name"
        :background-color="option.background"
        text-color="var(--color-text-primary)"
      />
    </div>
    <div v-if="showCompanions" class="base-grid__new-col-companions" data-new-col-companions="true">
      <span class="base-grid__new-col-hint">{{ tGrid('base.grid.taskColumn.companionsLabel') }}</span>
      <CustomCheckbox
        v-for="choice in companionChoices"
        :key="choice.kind"
        :model-value="companions"
        :value="choice.kind"
        :disabled="busy"
        :data-new-col-companion="choice.kind"
        :class-names="{ label: 'base-grid__new-col-companion-label' }"
        @update:model-value="setCompanions"
      >
        <span class="base-grid__new-col-companion-name">{{ choice.label }}</span>
        <span class="base-grid__new-col-companion-desc">{{ choice.description }}</span>
      </CustomCheckbox>
    </div>
  </template>

  <label
    v-if="showOptionsText"
    class="base-grid__new-col-options"
  >
    <span class="base-grid__new-col-hint">
      {{ tGrid('base.grid.column.createOptionsLabel') }}
    </span>
    <CustomTextarea
      control-class="base-table-text-control"
      :model-value="optionsText"
      :rows="3"
      :placeholder="tGrid('base.grid.column.createOptionsPlaceholder')"
      :aria-label="tGrid('base.grid.column.createOptionsLabel')"
      :disabled="busy"
      data-create-col-options="true"
      @update:model-value="handleOptionsInput"
      @keydown="handleOptionsKeydown"
    />
  </label>

  <label
    v-if="type === 'relation' && !taskType"
    class="base-grid__new-col-relation"
  >
    <span class="base-grid__new-col-hint">
      {{ tGrid('base.grid.column.createTargetTableLabel') }}
    </span>
    <BaseGridRelationTargetSelect
      :model-value="targetTableId"
      :tables="relationTables"
      :disabled="busy"
      :translate="translate"
      data-create-col-target="true"
      @update:model-value="targetTableId = $event"
    />
  </label>

  <!-- 图片列和文件列名字相近、用途不同：一个由 Linnya 保管一份，一个只记文件在哪。 -->
  <p
    v-if="(type === 'file' || type === 'image')"
    class="base-grid__new-col-hint"
    data-new-col-file-hint="true"
  >
    {{ tGrid('base.grid.column.fileOrImageHint') }}
  </p>

  <p v-if="systemHintKey" class="base-grid__new-col-hint" data-new-col-system-hint="true">
    {{ tGrid(systemHintKey) }}
  </p>

  <BaseGridDisplayTypeSettings
    v-if="isDisplaySettingsColumnType(type)"
    :type="type"
    :settings="typeSettings"
    :disabled="busy"
    :translate="translate"
    @update:settings="typeSettings = $event"
  />

  <p v-if="displayError" class="base-grid__dialog-error" role="alert">
    {{ displayError }}
  </p>
</template>

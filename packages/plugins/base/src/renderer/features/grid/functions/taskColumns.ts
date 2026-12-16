import {
  TASK_COLUMN_OPTIONS,
  type BaseColumnChangeResult,
  TASK_COLUMN_TYPES,
  type BaseColumnCreateSpec,
  type BaseColumnOptionInput,
  type BaseColumnPlacement,
  type BaseColumnRole,
  type BaseColumnTypeId,
  type BaseTaskColumnType,
  toTaskOptions,
} from '@plugin/base/shared';
import {
  GRID_MESSAGES_EN,
  GRID_MESSAGES_ZH,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import { pickNextOptionColor } from './gridColumnMenu';
import type { BaseGridColumn } from '../definitions/gridTypes';

/** 类型选择器里的一项：普通列类型，或九种任务列之一。任务列在布局里仍是普通显示类型加任务用途。 */
export type GridColumnKind = BaseColumnTypeId | BaseTaskColumnType;

export const TASK_COLUMN_ORDER = Object.keys(TASK_COLUMN_TYPES) as readonly BaseTaskColumnType[];

/** 第一次添加任务状态时默认一起勾上的列：没有它们，Agent 领到任务也不知道该做什么、先做哪条。 */
export const TASK_COMPANION_DEFAULTS: readonly BaseTaskColumnType[] = [
  'task_assignee',
  'task_priority',
  'task_due',
  'task_brief',
];

/**
 * 后端只允许新建验收列和前置任务列：验收的两个选项 ID 在创建时定死，已有列的值无法对应；
 * 前置任务必须指向本表，已有关系列的目标可能是别处。
 */
const CREATE_ONLY: ReadonlySet<BaseTaskColumnType> = new Set(['task_acceptance', 'task_prerequisites']);

export function isTaskColumnType(kind: string): kind is BaseTaskColumnType {
  return Object.prototype.hasOwnProperty.call(TASK_COLUMN_TYPES, kind);
}

export function taskTypeOfRole(role: BaseColumnRole): BaseTaskColumnType {
  const found = TASK_COLUMN_ORDER.find(kind => TASK_COLUMN_TYPES[kind].taskRole === role);
  if (!found) throw new Error(`未知的任务用途：${role}`);
  return found;
}

export function columnKindOf(column: Pick<BaseGridColumn, 'type' | 'taskRole'>): GridColumnKind {
  return column.taskRole ? taskTypeOfRole(column.taskRole) : column.type;
}

/** 选中的种类落到布局里的显示类型与任务用途；普通类型没有用途。 */
export function columnKindTarget(kind: GridColumnKind): {
  readonly type: BaseColumnTypeId;
  readonly taskRole: BaseColumnRole | null;
} {
  return isTaskColumnType(kind)
    ? { type: TASK_COLUMN_TYPES[kind].type, taskRole: TASK_COLUMN_TYPES[kind].taskRole }
    : { type: kind, taskRole: null };
}

export function taskColumnLabel(translate: GridTranslateFn, kind: BaseTaskColumnType): string {
  return formatGridMessage(translate, `base.grid.taskColumn.type.${kind}`);
}

export function taskColumnDescription(translate: GridTranslateFn, kind: BaseTaskColumnType): string {
  return formatGridMessage(translate, `base.grid.taskColumn.desc.${kind}`);
}

/** 本表已有的任务列：种类 → 列名。编辑某列时传它的 ID，这一列自己不算“已有”。 */
export function taskColumnHolders(
  columns: readonly Pick<BaseGridColumn, 'id' | 'label' | 'type' | 'taskRole'>[],
  ownColumnId?: string
): ReadonlyMap<BaseTaskColumnType, string> {
  const holders = new Map<BaseTaskColumnType, string>();
  for (const column of columns) {
    if (column.taskRole && column.id !== ownColumnId) {
      holders.set(taskTypeOfRole(column.taskRole), column.label);
    }
  }
  return holders;
}

export interface TaskColumnChoice {
  readonly value: BaseTaskColumnType;
  readonly text: string;
  readonly description: string;
  readonly keywords: readonly string[];
  /** 不可选时的原因：本表已有同种用途，或只能在新建列时选。 */
  readonly disabledReason: string | null;
}

/** 类型菜单里“任务”一组的九项。改已有列的类型时，验收和前置任务只能新建，不可选。 */
export function listTaskColumnChoices(
  translate: GridTranslateFn,
  holders: ReadonlyMap<BaseTaskColumnType, string>,
  mode: 'create' | 'change'
): readonly TaskColumnChoice[] {
  const group = [GRID_MESSAGES_ZH['base.grid.taskColumn.group'], GRID_MESSAGES_EN['base.grid.taskColumn.group'], 'task'];
  return TASK_COLUMN_ORDER.map(kind => {
    const labelKey: GridMessageKey = `base.grid.taskColumn.type.${kind}`;
    const holder = holders.get(kind);
    return {
      value: kind,
      text: taskColumnLabel(translate, kind),
      description: taskColumnDescription(translate, kind),
      keywords: [...group, GRID_MESSAGES_ZH[labelKey], GRID_MESSAGES_EN[labelKey], kind],
      disabledReason:
        holder !== undefined
          ? formatGridMessage(translate, 'base.grid.taskColumn.added', { column: holder })
          : mode === 'change' && CREATE_ONLY.has(kind)
            ? formatGridMessage(translate, 'base.grid.taskColumn.createOnly')
            : null,
    };
  });
}

/** 默认选项名随界面语言：中文界面与共享定义一致，英文界面换成英文名，类别和颜色不变。 */
const DEFAULT_OPTION_NAME_KEYS: Readonly<Record<string, GridMessageKey>> = {
  待分诊: 'base.grid.taskColumn.option.triage',
  待办: 'base.grid.taskColumn.option.todo',
  进行中: 'base.grid.taskColumn.option.doing',
  待审核: 'base.grid.taskColumn.option.review',
  已完成: 'base.grid.taskColumn.option.done',
  已取消: 'base.grid.taskColumn.option.canceled',
  紧急: 'base.grid.taskColumn.option.urgent',
  高: 'base.grid.taskColumn.option.high',
  普通: 'base.grid.taskColumn.option.normal',
  低: 'base.grid.taskColumn.option.low',
  通过: 'base.grid.taskColumn.option.passed',
  未通过: 'base.grid.taskColumn.option.rejected',
};

/**
 * 新建时随列一起提交的默认选项，名称随界面语言。验收列只传两个名称，依次表示通过、未通过，
 * 两个 ID 仍由后端在创建时登记。没有默认选项的用途省略。
 */
export function defaultTaskColumnOptions(
  translate: GridTranslateFn,
  kind: BaseTaskColumnType
): readonly BaseColumnOptionInput[] | undefined {
  const role = TASK_COLUMN_TYPES[kind].taskRole;
  return TASK_COLUMN_OPTIONS[role]?.map(option => {
    const key = DEFAULT_OPTION_NAME_KEYS[option.name];
    return key ? { ...option, name: formatGridMessage(translate, key) } : option;
  });
}

/**
 * 一种任务列的建列规格。依据、产出默认不限目标，前置任务由后端指向本表，都不带关系目标。
 * options 不给时用默认选项。
 */
export function taskColumnCreateSpec(
  translate: GridTranslateFn,
  kind: BaseTaskColumnType,
  request: {
    readonly name: string;
    readonly viewId: string | null;
    readonly placement?: BaseColumnPlacement;
    readonly options?: readonly BaseColumnOptionInput[];
    readonly allowSimilar?: boolean;
  }
): BaseColumnCreateSpec {
  const { type, taskRole } = TASK_COLUMN_TYPES[kind];
  const options = request.options ?? defaultTaskColumnOptions(translate, kind);
  return {
    name: request.name,
    type,
    taskRole,
    viewId: request.viewId,
    ...(options ? { options } : {}),
    ...(request.placement ? { placement: request.placement } : {}),
    ...(request.allowSimilar ? { allowSimilar: true } : {}),
  };
}

/**
 * 一次建多列。后端按顺序逐列插入，每列都相对同一锚点：插在左侧时顺序自然保留，
 * 插在右侧时后插入的会排在前面，所以倒着发，读回执时再倒回来。
 */
export function orderedBatchSpecs(specs: readonly BaseColumnCreateSpec[]): {
  readonly specs: readonly BaseColumnCreateSpec[];
  readonly reversed: boolean;
} {
  const reversed = specs[0]?.placement?.side === 'right';
  return { specs: reversed ? [...specs].reverse() : specs, reversed };
}

/**
 * 任务列相关失败码的说明。后端说明是中文，这几种界面会经常遇到，按界面语言另写；
 * 其余失败照后端原文显示。
 */
export function formatTaskColumnFailure(
  translate: GridTranslateFn,
  failure: { readonly code: string; readonly claimedCount?: number }
): string | null {
  if (failure.code === 'task_status_claimed' && failure.claimedCount !== undefined) {
    return formatGridMessage(translate, 'base.grid.taskColumn.claimed', { count: failure.claimedCount });
  }
  if (failure.code === 'task_status_missing_todo') {
    return formatGridMessage(translate, 'base.grid.taskColumn.missingTodo');
  }
  return null;
}

/** 列头图标的悬停说明：说清这是哪种任务列、起什么作用，列改过名也认得出。 */
export function taskColumnHeaderTip(
  translate: GridTranslateFn,
  column: Pick<BaseGridColumn, 'taskRole'>
): string | null {
  if (!column.taskRole) return null;
  const kind = taskTypeOfRole(column.taskRole);
  return formatGridMessage(translate, 'base.grid.taskColumn.headerTip', {
    type: taskColumnLabel(translate, kind),
    description: taskColumnDescription(translate, kind),
  });
}

/** 预览是否就是选中的那一种：同为单选存储的状态、优先级、验收靠任务用途区分。 */
export function previewMatchesKind(
  preview: { readonly type: BaseColumnTypeId; readonly taskRole?: BaseColumnRole },
  kind: GridColumnKind
): boolean {
  return columnKindOf(preview) === kind;
}

/** 编辑对话框里的选项：任务状态列把本表的不领取标记显示成待分诊，其余列原样。 */
export function columnOptionsForEditing(
  column: Pick<BaseGridColumn, 'options' | 'unclaimableOptionIds'>
): readonly BaseColumnOptionInput[] {
  return toTaskOptions(column.options ?? [], column.unclaimableOptionIds);
}

/**
 * 格内直接新建选项时发给后端的完整选项数组。已有选项先经 columnOptionsForEditing 保留待分诊类别，
 * 新选项的默认类别与列设置一致：任务状态列不带类别，普通状态列归入待办，其余列无类别。
 */
export function appendedColumnOptionInputs(
  column: Pick<BaseGridColumn, 'type' | 'taskRole' | 'options' | 'unclaimableOptionIds'>,
  name: string
): readonly BaseColumnOptionInput[] {
  const existing = columnOptionsForEditing(column);
  return [
    ...existing,
    {
      name,
      color: pickNextOptionColor(existing.map(option => option.color)),
      ...(column.type === 'status' && column.taskRole !== 'status'
        ? { category: 'todo' as const }
        : {}),
    },
  ];
}

/**
 * 列变更成功后要给人看的任务提示：设为任务状态后留下的无人领取、无交付记录的行数，
 * 或撤销时本表已有同类任务列、只恢复成普通列。都不是错误，提示条照常显示。
 */
export function taskColumnChangeNotice(
  translate: GridTranslateFn,
  result: Pick<BaseColumnChangeResult, 'strandedTasks' | 'skippedTaskRole'>
): string | null {
  if (result.skippedTaskRole) return formatGridMessage(translate, 'base.grid.taskColumn.undoSkipped');
  if (result.strandedTasks) {
    return formatGridMessage(translate, 'base.grid.taskColumn.stranded', {
      doing: result.strandedTasks.doing,
      review: result.strandedTasks.review,
    });
  }
  return null;
}

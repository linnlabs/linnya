import type { SemanticRecordCondition } from '@app/schemas/semantic-field-values';
import type { JsonValue, SemanticValueTypeValue } from '@app/schemas';
import type { BaseColumnFormat } from './columnOperations';

export const BASE_COLUMN_TYPE_IDS = [
  'text',
  'number',
  'date',
  'datetime',
  'checkbox',
  'select',
  'multi_select',
  'url',
  'status',
  'relation',
  'image',
  // 只记本机文件在哪，不复制文件；状态、大小、修改时间都在显示时向 Host 现查。
  'file',
  'assignee',
  'recurrence',
  // 以下七种只换显示和编辑，落在已有的数字或文字存储上（自动编号的号码由 Core 分配）。
  'currency',
  'percent',
  'phone',
  'email',
  'rating',
  'autonumber',
  'color',
] as const;
export type BaseColumnTypeId = (typeof BASE_COLUMN_TYPE_IDS)[number];

/**
 * 可以开启“不允许重复”的显示类型：只有适合作身份或编号的值。金额和比例通常重复，显示精度也会隐藏差异；
 * 自动编号由宿主单独分配。后端校验和编辑列对话框共用这一份。
 */
export const BASE_UNIQUE_COLUMN_TYPES = [
  'text',
  'number',
  'phone',
  'url',
  'email',
  'date',
  'datetime',
] as const satisfies readonly BaseColumnTypeId[];

export function supportsUniqueValues(type: BaseColumnTypeId): boolean {
  return (BASE_UNIQUE_COLUMN_TYPES as readonly BaseColumnTypeId[]).includes(type);
}

/** 状态列也可选用 select 存储；新增显示方式不需要分配新的存储标识。 */
export type BaseStorageKind =
  | SemanticValueTypeValue
  | 'object_refs'
  | 'asset_refs'
  | 'file_links'
  | 'actor'
  | 'schedule';
/**
 * 每种列类型落到哪种存储。前后端共用这一张表：
 * 网格按存储判断“按数字处理”“按文字处理”，不必逐个列出货币、百分比这类显示类型。
 */
export const BASE_COLUMN_STORAGE = {
  text: 'text',
  number: 'number',
  date: 'date',
  datetime: 'datetime',
  checkbox: 'checkbox',
  select: 'select',
  multi_select: 'multi_select',
  url: 'url',
  status: 'select',
  relation: 'object_refs',
  image: 'asset_refs',
  file: 'file_links',
  assignee: 'actor',
  recurrence: 'schedule',
  currency: 'number',
  percent: 'number',
  phone: 'text',
  email: 'text',
  rating: 'number',
  autonumber: 'number',
  color: 'text',
} as const satisfies Record<BaseColumnTypeId, BaseStorageKind>;

/** 数字存储上的列都能做数值统计、按大小比较和右对齐显示。 */
export function isNumberStorageColumn(type: BaseColumnTypeId): boolean {
  return BASE_COLUMN_STORAGE[type] === 'number';
}

/** 查找在文字与网址存储里找子串，电话、邮箱、颜色这类文字存储的列一并可查。 */
export function isFindableColumn(type: BaseColumnTypeId): boolean {
  const storage = BASE_COLUMN_STORAGE[type];
  return storage === 'text' || storage === 'url';
}

/**
 * 每种列类型在列格式设置里可以带的键。格式只改显示，不改存储值；
 * 空数组的类型不接受格式设置。逐个类型列出：新增类型时必须在这里表态，
 * 前端撤回快照、菜单和后端校验都按这张表取键，给某类型加格式只改这一处。
 */
export const BASE_COLUMN_FORMAT_KEYS: Readonly<
  Record<BaseColumnTypeId, readonly (keyof BaseColumnFormat)[]>
> = {
  text: ['multiline'],
  number: ['decimalPlaces', 'useGrouping', 'abbreviate', 'prefix', 'suffix'],
  currency: ['currency', 'decimalPlaces', 'useGrouping'],
  percent: ['decimalPlaces', 'percentDisplay'],
  rating: ['ratingMax', 'ratingIcon'],
  autonumber: ['prefix', 'digits'],
  date: ['dateFormat'],
  datetime: ['dateFormat', 'timeFormat'],
  checkbox: [],
  // 单选、多选、状态的“图形加文字 / 标签”是 choiceDisplay，不在格式设置里。
  select: [],
  multi_select: [],
  url: ['urlDisplay'],
  status: [],
  relation: [],
  image: [],
  file: [],
  assignee: [],
  recurrence: ['recurrenceDisplay'],
  phone: [],
  email: [],
  color: ['colorDisplay'],
};

export type BaseValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string };

/** 选项名称与排序由调用方提供，同一种列类型可以同时用于多个字段。 */
export interface BaseColumnContext {
  readonly columnId: string;
  readonly label?: string;
  readonly options: readonly { readonly id: string; readonly label: string }[];
  /** 本表给这一列保存的显示设置，例如币种、评分上限、编号前缀。 */
  readonly settings?: BaseColumnFormat;
}

export interface BaseColumnTypeDefinition<Id extends BaseColumnTypeId = BaseColumnTypeId> {
  readonly id: Id;
  readonly storage: BaseStorageKind;
  readonly comparisons: readonly SemanticRecordCondition['kind'][];
  validate(value: JsonValue, column: BaseColumnContext): BaseValidationResult;
  sortKey(value: JsonValue, column: BaseColumnContext): string | number | null;
  displayText(value: JsonValue, column: BaseColumnContext): string;
}

/** 每个标识恰好登记一次，登记项的身份由键约束。 */
export type BaseColumnTypeRegistry = {
  readonly [Id in BaseColumnTypeId]: BaseColumnTypeDefinition<Id>;
};

/** 本机只有一位用户。界面候选、写入和筛选都用这一个编号，同一个人不会被记成几个执行者。 */
export const LOCAL_USER_ACTOR = { kind: 'user', id: 'local' } as const;

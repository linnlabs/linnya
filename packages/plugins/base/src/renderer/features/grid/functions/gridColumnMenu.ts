import type { JsonValue } from '@app/schemas';
import {
  type BaseChoiceDisplay,
  type BaseColumnFormat,
  type BaseColumnOption,
  type BaseColumnTypeId,
  type BaseSort,
  type BaseView,
} from '@plugin/base/shared';
import {
  GRID_MESSAGES_EN,
  GRID_MESSAGES_ZH,
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  getAvailableComparisonsForColumn,
  isColumnGroupable,
  isColumnSortable,
} from './gridViewQuery';

export type GridColumnMenuActionId =
  | 'edit'
  | 'insertLeft'
  | 'insertRight'
  | 'duplicate'
  | 'hide'
  | 'freeze'
  | 'unfreeze'
  | 'delete';
export type GridColumnMenuQueryActionId = 'sortAsc' | 'sortDesc' | 'filterBy' | 'groupBy';

export type GridOptionCategory = NonNullable<BaseColumnOption['category']>;
export type GridOptionColor = NonNullable<BaseColumnOption['color']>;

const OPTION_CATEGORY_ORDER: readonly GridOptionCategory[] = [
  'todo',
  'doing',
  'review',
  'done',
  'canceled',
];

const OPTION_COLOR_ORDER: readonly GridOptionColor[] = [
  'gray',
  'brown',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'red',
  'indigo',
  'teal',
  'mint',
  'slate',
  'lime',
  'crimson',
];

/** 新建选项自动取色的优先轮换顺序（优先鲜明易区分色相，避免连续撞色）。 */
const AUTO_OPTION_COLOR_CYCLE: readonly GridOptionColor[] = [
  'blue',
  'green',
  'orange',
  'purple',
  'teal',
  'pink',
  'yellow',
  'indigo',
  'red',
  'mint',
  'lime',
  'crimson',
  'brown',
  'slate',
  'gray',
];

export interface GridColumnMenuActionItem {
  readonly id: GridColumnMenuActionId;
  readonly label: string;
  readonly danger?: boolean;
}

export interface GridColumnMenuQueryActionItem {
  readonly id: GridColumnMenuQueryActionId;
  readonly label: string;
  readonly active?: boolean;
}

export interface EditableColumnOptionDraft {
  readonly key: string;
  readonly id?: string;
  readonly name: string;
  readonly category: GridOptionCategory | '';
  readonly color: GridOptionColor | '';
}

export type NormalizeColumnOptionsResult =
  | { readonly ok: true; readonly options: readonly BaseColumnOption[] }
  | { readonly ok: false; readonly message: string };

export interface GridInvalidReferenceNotice {
  readonly key: string;
  readonly columnId: string;
  readonly usage: 'filter' | 'sort' | 'group';
  readonly message: string;
}

const OPTION_EDITABLE_TYPES: ReadonlySet<BaseColumnTypeId> = new Set([
  'select',
  'multi_select',
  'status',
]);

export const COLUMN_TYPE_LABEL_KEYS: Readonly<Record<BaseColumnTypeId, GridMessageKey>> = {
  text: 'base.grid.columnType.text',
  number: 'base.grid.columnType.number',
  date: 'base.grid.columnType.date',
  datetime: 'base.grid.columnType.datetime',
  checkbox: 'base.grid.columnType.checkbox',
  select: 'base.grid.columnType.select',
  multi_select: 'base.grid.columnType.multi_select',
  url: 'base.grid.columnType.url',
  status: 'base.grid.columnType.status',
  relation: 'base.grid.columnType.relation',
  image: 'base.grid.columnType.image',
  file: 'base.grid.columnType.file',
  assignee: 'base.grid.columnType.assignee',
  recurrence: 'base.grid.columnType.recurrence',
  currency: 'base.grid.columnType.currency',
  percent: 'base.grid.columnType.percent',
  phone: 'base.grid.columnType.phone',
  email: 'base.grid.columnType.email',
  rating: 'base.grid.columnType.rating',
  autonumber: 'base.grid.columnType.autonumber',
  color: 'base.grid.columnType.color',
};

export const OPTION_CATEGORY_LABEL_KEYS: Readonly<Record<GridOptionCategory, GridMessageKey>> = {
  todo: 'base.grid.optionCategory.todo',
  doing: 'base.grid.optionCategory.doing',
  review: 'base.grid.optionCategory.review',
  done: 'base.grid.optionCategory.done',
  canceled: 'base.grid.optionCategory.canceled',
};

export const OPTION_COLOR_LABEL_KEYS: Readonly<Record<GridOptionColor, GridMessageKey>> = {
  gray: 'base.grid.optionColor.gray',
  brown: 'base.grid.optionColor.brown',
  orange: 'base.grid.optionColor.orange',
  yellow: 'base.grid.optionColor.yellow',
  green: 'base.grid.optionColor.green',
  blue: 'base.grid.optionColor.blue',
  purple: 'base.grid.optionColor.purple',
  pink: 'base.grid.optionColor.pink',
  red: 'base.grid.optionColor.red',
  indigo: 'base.grid.optionColor.indigo',
  teal: 'base.grid.optionColor.teal',
  mint: 'base.grid.optionColor.mint',
  slate: 'base.grid.optionColor.slate',
  lime: 'base.grid.optionColor.lime',
  crimson: 'base.grid.optionColor.crimson',
};

export function isOptionEditableColumnType(
  type: BaseColumnTypeId
): type is 'select' | 'multi_select' | 'status' {
  return OPTION_EDITABLE_TYPES.has(type);
}

export function isChoiceDisplayColumnType(type: BaseColumnTypeId): type is 'select' | 'status' {
  return type === 'select' || type === 'status';
}

export function isFormatEditableColumnType(type: BaseColumnTypeId): type is 'number' | 'text' {
  return type === 'number' || type === 'text';
}

/** 带专属显示设置（币种、小数位、评分上限、编号前缀与位数）的列类型，设置面板按类型渲染。 */
export type DisplaySettingsColumnType = 'currency' | 'percent' | 'rating' | 'autonumber';
export function isDisplaySettingsColumnType(
  type: BaseColumnTypeId
): type is DisplaySettingsColumnType {
  return type === 'currency' || type === 'percent' || type === 'rating' || type === 'autonumber';
}

/**
 * 本类型认的显示设置，键按固定次序排列，可直接比较是否改动。
 * 只取本类型的键：改型前留下的其他类型设置（例如数字列的千分位）不算本列当前的设置。
 * 不补默认值，没设过的键保持缺省，免得打开再保存就被当成一次改动。
 */
export function displaySettingsOf(
  type: DisplaySettingsColumnType,
  settings: BaseColumnFormat = {}
): BaseColumnFormat {
  const decimals = settings.decimalPlaces !== undefined ? { decimalPlaces: settings.decimalPlaces } : {};
  switch (type) {
    case 'currency':
      return { ...(settings.currency ? { currency: settings.currency } : {}), ...decimals };
    case 'percent':
      return decimals;
    case 'rating':
      return settings.ratingMax !== undefined ? { ratingMax: settings.ratingMax } : {};
    case 'autonumber':
      return {
        ...(settings.prefix ? { prefix: settings.prefix } : {}),
        ...(settings.digits !== undefined ? { digits: settings.digits } : {}),
      };
  }
}

export function sameDisplaySettings(
  type: DisplaySettingsColumnType,
  a: BaseColumnFormat | undefined,
  b: BaseColumnFormat | undefined
): boolean {
  return JSON.stringify(displaySettingsOf(type, a)) === JSON.stringify(displaySettingsOf(type, b));
}

/**
 * 解析单选/状态列生效的展示样式：优先读取列投影的 `choiceDisplay`，缺省时状态列默认图形加文字、单选列默认标签。
 */
export function resolveColumnChoiceDisplay(
  column: Pick<BaseGridColumn, 'type' | 'choiceDisplay'>
): BaseChoiceDisplay {
  if (column.choiceDisplay === 'symbol_text' || column.choiceDisplay === 'tag') {
    return column.choiceDisplay;
  }
  return column.type === 'status' ? 'symbol_text' : 'tag';
}

export function normalizeOptionNameKey(name: string): string {
  return name.trim().normalize('NFKC').toLowerCase();
}

export function findOptionByName(
  options: readonly BaseColumnOption[] | undefined,
  name: string
): BaseColumnOption | undefined {
  const key = normalizeOptionNameKey(name);
  if (!key) return undefined;
  return (options ?? []).find(opt => normalizeOptionNameKey(opt.name) === key);
}

export function hasMatchingOptionName(
  options: readonly BaseColumnOption[] | undefined,
  query: string
): boolean {
  return Boolean(findOptionByName(options, query));
}

/**
 * 为新选项自动轮换取色：从优先色相队列中选择当前出现次数最少的颜色，避免连续撞色。
 */
export function pickNextOptionColor(
  existingColors: readonly (GridOptionColor | '' | null | undefined)[]
): GridOptionColor {
  const counts = new Map<GridOptionColor, number>();
  for (const color of AUTO_OPTION_COLOR_CYCLE) counts.set(color, 0);
  for (const raw of existingColors) {
    if (raw && counts.has(raw)) {
      counts.set(raw, (counts.get(raw) ?? 0) + 1);
    }
  }
  let chosen: GridOptionColor = AUTO_OPTION_COLOR_CYCLE[0];
  let bestCount = Number.POSITIVE_INFINITY;
  for (const color of AUTO_OPTION_COLOR_CYCLE) {
    const count = counts.get(color) ?? 0;
    if (count < bestCount) {
      bestCount = count;
      chosen = color;
    }
  }
  return chosen;
}

/**
 * 状态列建列时的默认预填选项：待办（gray/todo）、进行中（blue/doing）、已完成（green/done）。
 */
export function createDefaultStatusOptionDrafts(
  translate: GridTranslateFn = defaultGridMessageTranslate
): readonly EditableColumnOptionDraft[] {
  return [
    {
      key: 'default:todo',
      name: formatGridMessage(translate, 'base.grid.optionDefault.todo'),
      category: 'todo',
      color: 'gray',
    },
    {
      key: 'default:doing',
      name: formatGridMessage(translate, 'base.grid.optionDefault.doing'),
      category: 'doing',
      color: 'blue',
    },
    {
      key: 'default:done',
      name: formatGridMessage(translate, 'base.grid.optionDefault.done'),
      category: 'done',
      color: 'green',
    },
  ];
}

export function createNextOptionDraft(
  existingDrafts: readonly EditableColumnOptionDraft[],
  columnType: 'select' | 'multi_select' | 'status',
  key: string
): EditableColumnOptionDraft {
  return {
    key,
    name: '',
    category: columnType === 'status' ? 'todo' : '',
    color: pickNextOptionColor(existingDrafts.map(item => item.color)),
  };
}

export function createDefaultOptionDraftsForColumnType(
  columnType: 'select' | 'multi_select' | 'status',
  translate: GridTranslateFn = defaultGridMessageTranslate
): readonly EditableColumnOptionDraft[] {
  if (columnType === 'status') {
    return createDefaultStatusOptionDrafts(translate);
  }
  return [createNextOptionDraft([], columnType, 'default:opt_1')];
}

/**
 * 找出已被从草稿中删除的“已有选项”（带持久化 id），用于保存前提示会清空使用这些选项的单元格。
 */
export function findRemovedExistingOptions(
  originalOptions: readonly BaseColumnOption[] | undefined,
  currentDrafts: readonly EditableColumnOptionDraft[]
): readonly BaseColumnOption[] {
  if (!originalOptions || originalOptions.length === 0) return [];
  const keptIds = new Set(
    currentDrafts.map(draft => draft.id).filter((id): id is string => typeof id === 'string')
  );
  return originalOptions.filter(opt => typeof opt.id === 'string' && !keptIds.has(opt.id));
}

export type ColumnTypeGroupId = 'basic' | 'choice' | 'relation' | 'auto';

export interface ColumnTypeChoice {
  readonly value: BaseColumnTypeId;
  readonly text: string;
  /** 搜索时也能命中的词：中英文名都算（中文界面里输 url、email 也找得到），再加类型标识。 */
  readonly keywords: readonly string[];
}

export interface ColumnTypeChoiceGroup {
  readonly id: ColumnTypeGroupId;
  readonly label: string;
  readonly types: readonly ColumnTypeChoice[];
}

/**
 * 新建列和改类型共用的分组与顺序：货币、百分比、评分跟在数字后，电话、邮箱跟在网址后，颜色和自动编号放在基础组末尾。
 * 新增列类型时要排进这里，否则两处选择器都不会列出它。
 */
const COLUMN_TYPE_GROUPS: readonly {
  readonly id: ColumnTypeGroupId;
  readonly labelKey: GridMessageKey;
  readonly types: readonly BaseColumnTypeId[];
}[] = [
  {
    id: 'basic',
    labelKey: 'base.grid.columnTypeGroup.basic',
    types: [
      'text',
      'number',
      'currency',
      'percent',
      'rating',
      'date',
      'datetime',
      'checkbox',
      'url',
      'phone',
      'email',
      'color',
      'autonumber',
    ],
  },
  { id: 'choice', labelKey: 'base.grid.columnTypeGroup.choice', types: ['select', 'multi_select', 'status'] },
  {
    id: 'relation',
    labelKey: 'base.grid.columnTypeGroup.relation',
    types: ['relation', 'image', 'file', 'assignee'],
  },
  { id: 'auto', labelKey: 'base.grid.columnTypeGroup.auto', types: ['recurrence'] },
];

/** 建列时可选的类型，按分组排好；筛掉后没有类型的分组不出现。 */
export function listColumnTypeGroups(
  translate: GridTranslateFn = defaultGridMessageTranslate,
  isOffered: (type: BaseColumnTypeId) => boolean = () => true
): readonly ColumnTypeChoiceGroup[] {
  return COLUMN_TYPE_GROUPS.flatMap(group => {
    const types = group.types.filter(isOffered).map(type => {
      const labelKey = COLUMN_TYPE_LABEL_KEYS[type];
      return {
        value: type,
        text: formatGridMessage(translate, labelKey),
        keywords: [GRID_MESSAGES_ZH[labelKey], GRID_MESSAGES_EN[labelKey], type],
      };
    });
    return types.length > 0
      ? [{ id: group.id, label: formatGridMessage(translate, group.labelKey), types }]
      : [];
  });
}

/** 改已有列的类型时可选的类型。 */
export function listChangeableColumnTypeGroups(
  currentType: BaseColumnTypeId,
  translate: GridTranslateFn = defaultGridMessageTranslate
): readonly ColumnTypeChoiceGroup[] {
  // 自动编号的号码只能在建列时由系统分配，不能从别的类型改过来；只有它本身是自动编号时才列出（且不能改走）。
  return listColumnTypeGroups(translate, type => type !== 'autonumber' || type === currentType);
}

export function listOptionCategorySelectOptions(
  translate: GridTranslateFn = defaultGridMessageTranslate
): readonly { readonly value: GridOptionCategory | ''; readonly text: string }[] {
  return [
    { value: '', text: formatGridMessage(translate, 'base.grid.optionCategory.none') },
    ...OPTION_CATEGORY_ORDER.map(category => ({
      value: category,
      text: formatGridMessage(translate, OPTION_CATEGORY_LABEL_KEYS[category]),
    })),
  ];
}

export function listOptionColorSelectOptions(
  translate: GridTranslateFn = defaultGridMessageTranslate
): readonly { readonly value: GridOptionColor | ''; readonly text: string }[] {
  return [
    { value: '', text: formatGridMessage(translate, 'base.grid.optionColor.none') },
    ...OPTION_COLOR_ORDER.map(color => ({
      value: color,
      text: formatGridMessage(translate, OPTION_COLOR_LABEL_KEYS[color]),
    })),
  ];
}

export function buildColumnMenuQueryActions(params: {
  readonly column: BaseGridColumn;
  readonly sorts?: readonly BaseSort[];
  readonly groupColumnId?: string;
  readonly translate?: GridTranslateFn;
}): readonly GridColumnMenuQueryActionItem[] {
  const translate = params.translate ?? defaultGridMessageTranslate;
  const items: GridColumnMenuQueryActionItem[] = [];
  const primarySort = params.sorts?.[0];

  if (isColumnSortable(params.column.type)) {
    items.push(
      {
        id: 'sortAsc',
        label: formatGridMessage(translate, 'base.grid.column.menu.sortAsc'),
        active: primarySort?.columnId === params.column.id && primarySort.direction === 'asc',
      },
      {
        id: 'sortDesc',
        label: formatGridMessage(translate, 'base.grid.column.menu.sortDesc'),
        active: primarySort?.columnId === params.column.id && primarySort.direction === 'desc',
      }
    );
  }

  if (getAvailableComparisonsForColumn(params.column.type).length > 0) {
    items.push({
      id: 'filterBy',
      label: formatGridMessage(translate, 'base.grid.column.menu.filterBy'),
    });
  }

  if (isColumnGroupable(params.column.type)) {
    const groupedByThis = params.groupColumnId === params.column.id;
    items.push({
      id: 'groupBy',
      label: formatGridMessage(
        translate,
        groupedByThis ? 'base.grid.column.menu.ungroup' : 'base.grid.column.menu.groupBy'
      ),
      active: groupedByThis,
    });
  }

  return items;
}

export function buildColumnMenuActions(params: {
  readonly column: BaseGridColumn;
  readonly columnIndex?: number;
  readonly isTitleColumn: boolean;
  readonly visibleColumnCount: number;
  readonly frozenColumnCount?: number;
  readonly hasColumnOperations: boolean;
  readonly hasSaveViewColumns: boolean;
  readonly canChangeFreeze?: boolean;
  readonly translate?: GridTranslateFn;
}): readonly GridColumnMenuActionItem[] {
  const translate = params.translate ?? defaultGridMessageTranslate;
  const items: GridColumnMenuActionItem[] = [];
  const columnIndex = params.columnIndex ?? (params.isTitleColumn ? 0 : 1);
  const effectiveFrozenCount = Math.min(
    Math.max(1, Math.floor(params.frozenColumnCount ?? 1)),
    Math.max(1, params.visibleColumnCount)
  );

  if (params.hasColumnOperations) {
    items.push({
      id: 'edit',
      label: formatGridMessage(translate, 'base.grid.column.menu.edit'),
    });
    if (!params.isTitleColumn) {
      items.push({
        id: 'insertLeft',
        label: formatGridMessage(translate, 'base.grid.column.menu.insertLeft'),
      });
    }
    items.push(
      {
        id: 'insertRight',
        label: formatGridMessage(translate, 'base.grid.column.menu.insertRight'),
      },
      {
        id: 'duplicate',
        label: formatGridMessage(translate, 'base.grid.column.menu.duplicate'),
      }
    );
  }

  // 标题列固定在首列不可隐藏；且表格至少保留一列。
  if (params.hasSaveViewColumns && !params.isTitleColumn && params.visibleColumnCount > 1) {
    items.push({
      id: 'hide',
      label: formatGridMessage(translate, 'base.grid.column.menu.hide'),
    });
  }

  if (params.canChangeFreeze !== false && params.visibleColumnCount > 1) {
    if (effectiveFrozenCount > 1 && columnIndex < effectiveFrozenCount) {
      items.push({
        id: 'unfreeze',
        label: formatGridMessage(translate, 'base.grid.column.menu.unfreeze'),
      });
    } else if (columnIndex > 0) {
      items.push({
        id: 'freeze',
        label: formatGridMessage(translate, 'base.grid.column.menu.freezeToHere'),
      });
    }
  }

  if (params.hasColumnOperations) {
    items.push({
      id: 'delete',
      label: formatGridMessage(translate, 'base.grid.column.menu.delete'),
      danger: true,
    });
  }

  return items;
}

export function createOptionDraftsFromColumn(
  options: readonly BaseColumnOption[] | undefined
): readonly EditableColumnOptionDraft[] {
  return (options ?? []).map((opt, index) => ({
    key: opt.id ? `id:${opt.id}` : `idx:${index}`,
    ...(opt.id ? { id: opt.id } : {}),
    name: opt.name,
    category: opt.category ?? '',
    color: opt.color ?? '',
  }));
}

export function normalizeEditableColumnOptions(
  drafts: readonly EditableColumnOptionDraft[],
  translate: GridTranslateFn = defaultGridMessageTranslate
): NormalizeColumnOptionsResult {
  const seen = new Set<string>();
  const normalized: BaseColumnOption[] = [];

  for (let i = 0; i < drafts.length; i += 1) {
    const draft = drafts[i];
    const trimmed = draft.name.trim();
    if (!trimmed) {
      return {
        ok: false,
        message: formatGridMessage(translate, 'base.grid.column.optionsBlankName', {
          index: i + 1,
        }),
      };
    }
    const folded = trimmed.normalize('NFKC').toLowerCase();
    if (seen.has(folded)) {
      return {
        ok: false,
        message: formatGridMessage(translate, 'base.grid.column.optionsDuplicateName', {
          name: trimmed,
        }),
      };
    }
    seen.add(folded);
    // 类别和颜色显式置为 null 表示清除旧外观，保留稳定选项 id 避免改名拆断已有记录引用。
    normalized.push({
      ...(draft.id ? { id: draft.id } : {}),
      name: trimmed,
      category: draft.category === '' ? null : draft.category,
      color: draft.color === '' ? null : draft.color,
    });
  }

  return { ok: true, options: normalized };
}

export function formatInvalidReferenceNotices(
  invalidReferences: BaseView['invalidReferences'] | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate
): readonly GridInvalidReferenceNotice[] {
  if (!invalidReferences || invalidReferences.length === 0) return [];
  return invalidReferences.map(ref => ({
    key: `${ref.usage}:${ref.columnId}`,
    columnId: ref.columnId,
    usage: ref.usage,
    message: resolveGridText(translate, `base.view.invalid.${ref.usage}`, {
      field: ref.label,
    }),
  }));
}

export function formatPreviewSampleValue(
  value: JsonValue | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate
): string {
  if (value === null || value === undefined) {
    return formatGridMessage(translate, 'base.grid.conflict.emptyValue');
  }
  if (typeof value === 'string') {
    return value.length > 0 ? value : formatGridMessage(translate, 'base.grid.conflict.emptyValue');
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

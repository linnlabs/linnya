import type { JsonValue } from '@app/schemas';
import {
  BASE_COLUMN_TYPE_IDS,
  type BaseColumnOption,
  type BaseColumnTypeId,
  type BaseView,
} from '@plugin/base/shared';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';

export type GridColumnMenuActionId = 'rename' | 'options' | 'changeType' | 'hide' | 'delete';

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

export interface GridColumnMenuActionItem {
  readonly id: GridColumnMenuActionId;
  readonly label: string;
  readonly danger?: boolean;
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
  assignee: 'base.grid.columnType.assignee',
  recurrence: 'base.grid.columnType.recurrence',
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

export function isOptionEditableColumnType(type: BaseColumnTypeId): boolean {
  return OPTION_EDITABLE_TYPES.has(type);
}

export function listColumnTypeSelectOptions(
  translate: GridTranslateFn = defaultGridMessageTranslate
): readonly { readonly value: BaseColumnTypeId; readonly text: string }[] {
  return BASE_COLUMN_TYPE_IDS.map(type => ({
    value: type,
    text: formatGridMessage(translate, COLUMN_TYPE_LABEL_KEYS[type]),
  }));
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

export function buildColumnMenuActions(params: {
  readonly column: BaseGridColumn;
  readonly isTitleColumn: boolean;
  readonly visibleColumnCount: number;
  readonly hasColumnOperations: boolean;
  readonly hasSaveViewColumns: boolean;
  readonly translate?: GridTranslateFn;
}): readonly GridColumnMenuActionItem[] {
  const translate = params.translate ?? defaultGridMessageTranslate;
  const items: GridColumnMenuActionItem[] = [];

  if (params.hasColumnOperations) {
    items.push({
      id: 'rename',
      label: formatGridMessage(translate, 'base.grid.column.menu.rename'),
    });
    if (isOptionEditableColumnType(params.column.type)) {
      items.push({
        id: 'options',
        label: formatGridMessage(translate, 'base.grid.column.menu.editOptions'),
      });
    }
    items.push({
      id: 'changeType',
      label: formatGridMessage(translate, 'base.grid.column.menu.changeType'),
    });
  }

  // 标题列固定在首列不可隐藏；且表格至少保留一列。
  if (params.hasSaveViewColumns && !params.isTitleColumn && params.visibleColumnCount > 1) {
    items.push({
      id: 'hide',
      label: formatGridMessage(translate, 'base.grid.column.menu.hide'),
    });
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

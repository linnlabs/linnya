import type { CustomSelectOption } from '@linnya/renderer-ui';
import { ExternalLinkIcon } from '@linnya/renderer-ui/icons';
import type { BaseSort, BaseView } from '@plugin/base/shared';
import { generationSourceRole } from '../../../../shared/features/generation/inputTypes';
import type {
  ColumnChoiceFilterState,
  GridColumnMenuActionId,
  GridColumnMenuActionItem,
  GridColumnMenuCommand,
  GridColumnMenuQueryActionItem,
  GridColumnMenuSpecialNode,
} from '../definitions/columnMenuTypes';
import { formatGenerationMessage } from '../definitions/generationMessages';
import type { GenerationHeaderState } from '../definitions/generationTypes';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { readColumnChoiceFilter } from './columnChoiceFilter';
import { formatColumnMenuMessage } from '../definitions/columnMenuMessages';
import { columnIngestSourceName } from './columnIngestSource';
import {
  columnMenuSpecialItems,
  columnSortLabels,
  type ColumnMenuSpecialContext,
} from './columnMenuRegistry';
import {
  getAvailableComparisonsForColumn,
  getComparisonMessageKey,
  isColumnGroupable,
  isColumnSortable,
} from './gridViewQuery';
import { optionColorDot } from './optionColorDot';

type MenuOption = CustomSelectOption<string>;

/** 左右插入 · 复制列 · 隐藏列 · 冻结到此列 / 取消冻结，固定次序，不随类型变。 */
const STRUCTURE_ACTION_ORDER: readonly GridColumnMenuActionId[] = [
  'insertLeft',
  'insertRight',
  'duplicate',
  'hide',
  'freeze',
  'unfreeze',
];

/** 排序（说法按类型）、按此列筛选、按此列分组 / 取消分组；能不能做都按共享的查询能力表。 */
export function buildColumnMenuQueryActions(params: {
  readonly column: BaseGridColumn;
  readonly sorts?: readonly BaseSort[];
  readonly groupColumnId?: string;
  readonly filter?: BaseView['filter'];
  readonly translate?: GridTranslateFn;
}): readonly GridColumnMenuQueryActionItem[] {
  const translate = params.translate ?? defaultGridMessageTranslate;
  const items: GridColumnMenuQueryActionItem[] = [];
  const primarySort = params.sorts?.[0];

  const sortLabels = isColumnSortable(params.column.type)
    ? columnSortLabels(params.column.type, translate)
    : null;
  if (sortLabels) {
    items.push(
      {
        id: 'sortAsc',
        label: sortLabels.asc,
        active: primarySort?.columnId === params.column.id && primarySort.direction === 'asc',
      },
      {
        id: 'sortDesc',
        label: sortLabels.desc,
        active: primarySort?.columnId === params.column.id && primarySort.direction === 'desc',
      }
    );
  }

  if (getAvailableComparisonsForColumn(params.column.type).length > 0) {
    const choiceFilter = readColumnChoiceFilter(params.filter, params.column);
    items.push({
      id: 'filterBy',
      label: formatGridMessage(translate, 'base.grid.column.menu.filterBy'),
      ...(choiceFilter ? { choiceFilter } : {}),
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

export interface ColumnMenuOptionsInput {
  readonly column: BaseGridColumn;
  readonly columnActions: readonly GridColumnMenuActionItem[];
  readonly queryActions: readonly GridColumnMenuQueryActionItem[];
  readonly canCreateAiColumn: boolean;
  readonly hasGenerationPort: boolean;
  readonly generationHeaderState: Pick<
    GenerationHeaderState,
    'isRunning' | 'isStopping' | 'failedCount'
  > | null;
  readonly pendingFileLinks: ColumnMenuSpecialContext['pendingFileLinks'];
  readonly relationTarget?: ColumnMenuSpecialContext['relationTarget'];
  readonly translate: GridTranslateFn;
}

export interface ColumnMenuOptions {
  readonly options: readonly MenuOption[];
  /** 选项值 → 要做的事；子菜单父项不在表里。 */
  readonly commands: ReadonlyMap<string, GridColumnMenuCommand>;
  /** 任何一层有选中项时打开对勾位，子菜单才能标出当前是哪一项。 */
  readonly showSelectedCheckmark: boolean;
}

/**
 * 拼出整份列头菜单，自上而下：专属 → 编辑列 → 插入 / 复制 / 隐藏 / 冻结 → 排序 → 筛选 / 分组 → 生成 → 删除。
 * 专属项放最上面：打开某一列的菜单，最可能是想调这一列特有的东西；通用项各类型一样，位置固定在下面更好找。
 */
export function buildColumnMenuOptions(input: ColumnMenuOptionsInput): ColumnMenuOptions {
  const commands = new Map<string, GridColumnMenuCommand>();
  const actionById = new Map(input.columnActions.map(item => [item.id, item] as const));

  const register = (value: string, command: GridColumnMenuCommand): string => {
    commands.set(value, command);
    return value;
  };

  const specialOption = (node: GridColumnMenuSpecialNode): MenuOption => {
    if (node.kind === 'separator') return { isSeparator: true };
    const value = `special:${node.id}`;
    const className = `base-grid__menu-opt--special-${node.id}`;
    if (node.kind === 'submenu') {
      return { value, text: node.label, className, children: node.children.map(specialOption) };
    }
    if (node.kind === 'note') return { value, text: node.label, className, disabled: true };
    return {
      value: register(value, node.command),
      text: node.label,
      className,
      ...(node.selected ? { selected: true } : {}),
      ...(node.toggle ? { toggle: true } : {}),
      ...(node.opensElsewhere ? { rightIconComponent: ExternalLinkIcon } : {}),
      ...(node.example !== undefined
        ? {
            shortcut: node.example,
            shortcutClassName: node.selected
              ? 'base-grid__menu-example base-grid__menu-example--current'
              : 'base-grid__menu-example',
          }
        : {}),
    };
  };

  const actionOption = (item: GridColumnMenuActionItem): MenuOption => ({
    value: register(`action:${item.id}`, { kind: 'action', action: item.id }),
    text: item.label,
    className: `base-grid__menu-opt--action-${item.id}`,
    ...(item.danger ? { variant: 'danger' as const } : {}),
  });

  const queryOption = (item: GridColumnMenuQueryActionItem): MenuOption => {
    const className = `base-grid__menu-opt--query-${item.id}`;
    if (item.choiceFilter) {
      return {
        value: `query:${item.id}`,
        text: item.label,
        className,
        children: choiceFilterOptions(input, item.choiceFilter, register),
      };
    }
    return {
      value: register(`query:${item.id}`, { kind: 'query', action: item.id }),
      text: item.label,
      selected: Boolean(item.active),
      className,
    };
  };

  const special = columnMenuSpecialItems({
    column: input.column,
    translate: input.translate,
    canEditColumn: actionById.has('edit'),
    pendingFileLinks: input.pendingFileLinks,
    ...(input.relationTarget ? { relationTarget: input.relationTarget } : {}),
  }).map(specialOption);

  if (input.column.ingestSource) {
    const ingestSource = input.column.ingestSource;
    special.push({
      value: 'column-source',
      text: formatColumnMenuMessage(input.translate, 'base.grid.column.menu.dataSource'),
      className: 'base-grid__menu-opt--column-source',
      children: [
        {
          value: register('source:manage', {
            kind: 'manageColumnSource',
            sourceId: ingestSource.sourceId,
          }),
          text: formatColumnMenuMessage(input.translate, 'base.grid.column.menu.manageDataSource'),
          description: columnIngestSourceName(ingestSource),
          className: 'base-grid__menu-opt--manage-source',
        },
        {
          value: register('source:lock', { kind: 'toggleSourceLock' }),
          text: formatColumnMenuMessage(input.translate, 'base.grid.column.menu.lockEditing'),
          toggle: true,
          selected: ingestSource.locked,
          className: 'base-grid__menu-opt--lock-source',
        },
      ],
    });
  }

  const edit = input.columnActions.filter(item => item.id === 'edit').map(actionOption);
  const structure = STRUCTURE_ACTION_ORDER.flatMap(id => {
    const item = actionById.get(id);
    return item ? [actionOption(item)] : [];
  });
  const sort = input.queryActions
    .filter(item => item.id === 'sortAsc' || item.id === 'sortDesc')
    .map(queryOption);
  const filterGroup = input.queryActions
    .filter(item => item.id === 'filterBy' || item.id === 'groupBy')
    .map(queryOption);
  const generation = generationOptions(input, register);
  const danger = input.columnActions.filter(item => item.danger).map(actionOption);

  const options: MenuOption[] = [];
  for (const section of [special, edit, structure, sort, filterGroup, generation, danger]) {
    if (section.length === 0) continue;
    if (options.length > 0) options.push({ isSeparator: true });
    options.push(...section);
  }
  return { options, commands, showSelectedCheckmark: hasSelectedOption(options) };
}

/** 开关项自带对勾槽位（组件库保证），不因为它开着就让整份菜单都留出对勾位。 */
function hasSelectedOption(options: readonly MenuOption[]): boolean {
  return options.some(
    option =>
      (option.selected === true && option.toggle !== true) ||
      hasSelectedOption(option.children ?? [])
  );
}

/** 标签列“按此列筛选 ›”：逐个勾选标签，勾选立即生效、菜单不关；清除后没有可接着做的事，照常关闭。 */
function choiceFilterOptions(
  input: ColumnMenuOptionsInput,
  state: ColumnChoiceFilterState,
  register: (value: string, command: GridColumnMenuCommand) => string
): MenuOption[] {
  const tags = (input.column.options ?? []).flatMap((option): MenuOption[] =>
    option.id === undefined
      ? []
      : [
          {
            value: register(`filter:option:${option.id}`, {
              kind: 'choiceFilter',
              change: { kind: 'option', optionId: option.id },
            }),
            text: option.name,
            iconComponent: optionColorDot(option.color),
            className: 'base-grid__menu-opt--filter-option',
            selected: state.optionIds.includes(option.id),
            toggle: true,
            keepOpen: true,
          },
        ]
  );
  return [
    ...tags,
    { isSeparator: true },
    {
      value: register('filter:empty', { kind: 'choiceFilter', change: { kind: 'empty' } }),
      text: resolveGridText(input.translate, getComparisonMessageKey('empty')),
      className: 'base-grid__menu-opt--filter-empty',
      selected: state.empty,
      toggle: true,
      keepOpen: true,
    },
    {
      value: register('filter:clear', { kind: 'choiceFilter', change: { kind: 'clear' } }),
      text: formatGridMessage(input.translate, 'base.grid.column.menu.clearFilter'),
      className: 'base-grid__menu-opt--filter-clear',
      disabled: !state.empty && state.optionIds.length === 0,
    },
  ];
}

/**
 * 根据此列生成 ›（文字 / 图片）及生成列的停止、重试、运行、编辑设置。
 * 能不能从这一列建生成列看列类型：文字类两种都能建；图片列只能当参考图建图片列；其余类型的值交给模型没有意义。
 */
function generationOptions(
  input: ColumnMenuOptionsInput,
  register: (value: string, command: GridColumnMenuCommand) => string
): MenuOption[] {
  const text = (key: Parameters<typeof formatGenerationMessage>[1], params?: Readonly<Record<string, number>>) =>
    formatGenerationMessage(input.translate, key, params);
  const leaf = (
    action: Extract<GridColumnMenuCommand, { kind: 'generation' }>['action'],
    label: string
  ): MenuOption => ({
    value: register(`gen:${action}`, { kind: 'generation', action }),
    text: label,
    className: `base-grid__menu-opt--gen-${action}`,
  });

  const section: MenuOption[] = [];
  const sourceRole = generationSourceRole(input.column.type);
  if (input.canCreateAiColumn && sourceRole === 'text') {
    section.push({
      value: 'gen:submenu',
      text: text('base.grid.generation.menuSection'),
      className: 'base-grid__menu-opt--gen-submenu',
      children: [
        leaf('createText', text('base.grid.generation.menuCreateTextShort')),
        leaf('createImage', text('base.grid.generation.menuCreateImageShort')),
      ],
    });
  } else if (input.canCreateAiColumn && sourceRole === 'reference_image') {
    // 图片列只有一种生成，不用只有一项的子菜单。
    section.push(leaf('createImage', text('base.grid.generation.menuCreateImageFromImage')));
  }

  if (input.hasGenerationPort && input.column.generation) {
    const state = input.generationHeaderState;
    if (state?.isRunning && !state.isStopping) {
      section.push(leaf('stop', text('base.grid.generation.menuStop')));
    } else if (!state?.isRunning && (state?.failedCount ?? 0) > 0) {
      section.push(
        leaf(
          'retry',
          text('base.grid.generation.menuRetryFailed', { count: state?.failedCount ?? 0 })
        )
      );
    }
    section.push(
      leaf('run', text('base.grid.generation.menuRun')),
      leaf('configure', text('base.grid.generation.menuConfigure'))
    );
  }
  return section;
}

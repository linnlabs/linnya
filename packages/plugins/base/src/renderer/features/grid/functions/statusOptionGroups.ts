import type { BaseColumnOption } from '@plugin/base/shared';
import type { GridOptionCategory } from './gridColumnMenu';

/** 状态选择器里一组选项：按类别分，没有类别的另成一组（`none`）。 */
export interface StatusOptionGroup {
  readonly category: GridOptionCategory | 'triage' | 'none';
  readonly options: readonly BaseColumnOption[];
}

const STATUS_CATEGORY_ORDER: readonly (GridOptionCategory | 'triage')[] = [
  'triage',
  'todo',
  'doing',
  'review',
  'done',
  'canceled',
];

/**
 * 状态选项按类别分组，组内保持列定义的次序。
 * 没有类别的选项（例如“暂停”“阻塞”）不属于待办：任务命令不把它们当待办，
 * 归进“待办”组会让人以为它们能被领取，所以单列一组放在最后。
 */
export function groupStatusOptions(options: readonly BaseColumnOption[]): readonly StatusOptionGroup[] {
  const groups: StatusOptionGroup[] = STATUS_CATEGORY_ORDER.map(category => ({
    category,
    options: options.filter(option => option.category === category),
  }));
  groups.push({ category: 'none', options: options.filter(option => !option.category) });
  return groups.filter(group => group.options.length > 0);
}

/** 状态选项前面画哪种图标：五个普通类别、任务状态列的待分诊，以及没有类别的 `none`。 */
export type StatusIconKind = GridOptionCategory | 'triage' | 'none';

/**
 * 格子、选择器、看板泳道、分组标题都从这里取图标种类。待分诊单独用待分诊的图形，
 * 不画成待办的空心圆；没有类别（暂停、阻塞）也不能被领取，画成中性的短横。
 */
export function statusIconKind(
  category: NonNullable<BaseColumnOption['category']> | null | undefined
): StatusIconKind {
  if (category === 'triage') return 'triage';
  return (category ?? 'none') as StatusIconKind;
}

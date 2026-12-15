import type { BaseColumnOption } from '@plugin/base/shared';
import type { GridOptionCategory } from './gridColumnMenu';

/** 状态选择器里一组选项：按类别分，没有类别的另成一组（`none`）。 */
export interface StatusOptionGroup {
  readonly category: GridOptionCategory | 'none';
  readonly options: readonly BaseColumnOption[];
}

const STATUS_CATEGORY_ORDER: readonly GridOptionCategory[] = [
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

/** 状态选项前面画哪种图标：五个类别各有一种，没有类别的是 `none`。 */
export type StatusIconKind = GridOptionCategory | 'none';

/**
 * 格子、选择器、看板泳道、分组标题都从这里取图标种类。没有类别的选项（暂停、阻塞）不能被领取，
 * 画成待办的空心圆会让人以为可以领，所以给一个中性的短横，颜色仍用选项自己的颜色。
 */
export function statusIconKind(category: GridOptionCategory | null | undefined): StatusIconKind {
  return category ?? 'none';
}

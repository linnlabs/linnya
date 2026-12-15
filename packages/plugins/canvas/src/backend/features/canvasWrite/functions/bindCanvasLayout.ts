import {
  CanvasCardIdSchema,
  CanvasLayoutOptionsSchema,
  type CanvasCommand,
  type CanvasElementId,
  type CanvasLayoutResult,
} from '../../../../shared';
import type { CanvasArrangeOptions } from '../../../../shared/cli/definitions/canvasCli';

/** 临时名字在提交事务内才获得最终ID，不能把worker预测ID当成已分配身份。 */
export function resolveCanvasLayoutOptions(
  options: CanvasArrangeOptions,
  refs: Readonly<Record<string, CanvasElementId>>
) {
  const resolve = (id: string) => CanvasCardIdSchema.parse(id.startsWith('$') ? refs[id] : id);
  return CanvasLayoutOptionsSchema.parse({
    ...options,
    elementIds: options.elementIds?.map(resolve),
    groups: options.groups?.map(group => group.map(resolve)),
  });
}
export function bindCanvasLayout(
  layout: Pick<CanvasLayoutResult, 'operations' | 'placedIds'>,
  refs: Readonly<Record<string, CanvasElementId>>,
  groups: readonly (readonly string[])[] = []
) {
  const logical = new Map(Object.entries(refs).map(([ref, id]) => [id, ref]));
  const name = (id: string) => logical.get(CanvasCardIdSchema.parse(id)) ?? id;
  const moved = new Set<string>(layout.operations.map(move => move.id));
  // 组里要带上算出位置恰好没变的卡：它们没有更新，但已经是排好的一部分；
  // 只带移动的卡时，提交清障会把留在原位的组员当成障碍，整组被推开一格。
  const placed = new Set<string>([...layout.placedIds, ...moved]);
  const assigned = new Set<string>();
  const layoutGroups = groups
    .map(group => group.filter(id => placed.has(id)))
    .filter(group => group.length)
    .map(group => {
      for (const id of group) assigned.add(id);
      return group;
    });
  const remaining = [...placed].filter(id => !assigned.has(id));
  if (remaining.length) layoutGroups.push(remaining);
  const operations: CanvasCommand[] = layout.operations.map(move => ({
    ...move,
    id: name(move.id),
  }));
  return {
    operations,
    // 整组都没动的组不参加提交清障。
    layoutGroups: layoutGroups
      .filter(group => group.some(id => moved.has(id)))
      .map(group => group.map(name)),
  };
}

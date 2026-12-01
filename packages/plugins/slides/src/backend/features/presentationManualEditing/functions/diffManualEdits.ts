import type {
  SlidesInsertedObject,
  SlidesManualEdits,
  SlidesManualTargetEdit,
} from '@plugin/slides/shared/authoringEditing';

type ChangeKind = 'added' | 'removed' | 'changed';

/**
 * 两版人工值块的差别，按页（slideKey）和对象（editKey）对齐。
 * 人工值块记录的是“当前有效值”，不是操作日志：同一对象拖了三次只留最后的位移，
 * 所以这里给出的是两版之间的净变化，不是用户做过的每一步。
 */
export type SlidesManualEditChange =
  | {
    readonly section: 'targets';
    readonly slideKey: string;
    readonly editKey: string;
    readonly change: ChangeKind;
    readonly before?: SlidesManualTargetEdit;
    readonly after?: SlidesManualTargetEdit;
  }
  | {
    readonly section: 'additions';
    readonly slideKey: string;
    readonly editKey: string;
    readonly change: ChangeKind;
    readonly before?: SlidesInsertedObject;
    readonly after?: SlidesInsertedObject;
  }
  | {
    readonly section: 'paintOrder';
    readonly slideKey: string;
    readonly change: ChangeKind;
    readonly before?: readonly string[];
    readonly after?: readonly string[];
  };

export function diffManualEdits(before: SlidesManualEdits, after: SlidesManualEdits): SlidesManualEditChange[] {
  const previous = new Map(before.slides.map(slide => [slide.slideKey, slide]));
  const next = new Map(after.slides.map(slide => [slide.slideKey, slide]));
  // 先按新版页序，再补上新版里已经没有的页，结果顺序和源码里读到的一致。
  const slideKeys = [...new Set([...next.keys(), ...previous.keys()])];
  const changes: SlidesManualEditChange[] = [];
  for (const slideKey of slideKeys) {
    const old = previous.get(slideKey);
    const current = next.get(slideKey);
    for (const entry of diffEntries(old?.targets ?? [], current?.targets ?? [])) {
      changes.push({ section: 'targets', slideKey, ...entry });
    }
    for (const entry of diffEntries(old?.additions ?? [], current?.additions ?? [])) {
      changes.push({ section: 'additions', slideKey, ...entry });
    }
    const change = classify(old?.paintOrder, current?.paintOrder);
    if (change) {
      changes.push({
        section: 'paintOrder', slideKey, change,
        ...(old?.paintOrder ? { before: old.paintOrder } : {}),
        ...(current?.paintOrder ? { after: current.paintOrder } : {}),
      });
    }
  }
  return changes;
}

function diffEntries<T extends { readonly editKey: string }>(
  before: readonly T[],
  after: readonly T[],
): { editKey: string; change: ChangeKind; before?: T; after?: T }[] {
  const previous = new Map(before.map(entry => [entry.editKey, entry]));
  const next = new Map(after.map(entry => [entry.editKey, entry]));
  const result: { editKey: string; change: ChangeKind; before?: T; after?: T }[] = [];
  for (const editKey of new Set([...next.keys(), ...previous.keys()])) {
    const old = previous.get(editKey);
    const current = next.get(editKey);
    const change = classify(old, current);
    if (change) result.push({ editKey, change, ...(old ? { before: old } : {}), ...(current ? { after: current } : {}) });
  }
  return result;
}

function classify(before: unknown, after: unknown): ChangeKind | null {
  if (before === undefined) return after === undefined ? null : 'added';
  if (after === undefined) return 'removed';
  return canonical(before) === canonical(after) ? null : 'changed';
}

/** 键序不算差别：同样的值换个字段顺序写回源码，不能被报成用户改过。 */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  });
}

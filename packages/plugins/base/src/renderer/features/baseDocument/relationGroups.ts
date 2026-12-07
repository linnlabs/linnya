import type { BaseRowQuery, BaseRowWindowSource } from '../../../shared/definitions/rowWindow';

type Bucket = Awaited<ReturnType<NonNullable<BaseRowWindowSource['groups']>>>['groups'][number];

/** 网格用组头文字作缓存键。只在当前视图内分配展示名，组内查询始终交回宿主的目标身份。 */
export function relationGroups(columnId: string | undefined, translate: (key: string) => string) {
  const targets = new Map<string, Bucket['key']>();
  const aliases = new Map<string, string>();
  const ordinals = new Map<string, number>();
  function present(bucket: Bucket): Bucket {
    const key = bucket.key;
    if (!columnId || !key || typeof key !== 'object') return bucket;
    const title =
      key.kind === 'unavailable'
        ? translate('base.group.unavailable')
        : bucket.label || translate('base.group.untitled');
    const identity = JSON.stringify([key.kind, 'id' in key ? key.id : null, title]);
    let name = aliases.get(identity);
    if (!name) {
      name = title;
      let ordinal = ordinals.get(title) ?? 1;
      while (targets.has(name)) name = `${title} (${++ordinal})`;
      ordinals.set(title, ordinal);
      targets.set(name, key);
      aliases.set(identity, name);
    }
    return { ...bucket, key: name };
  }
  function restore(group: BaseRowQuery['group']) {
    if (!group || group.columnId !== columnId || typeof group.key !== 'string') return group;
    const key = targets.get(group.key);
    if (!key) throw new Error('关系分组已变化，请重新读取。');
    return { ...group, key };
  }
  return { present, restore };
}

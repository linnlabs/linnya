import {
  computed,
  onScopeDispose,
  shallowRef,
  watch,
  type ComputedRef,
  type ShallowRef,
} from 'vue';
import type {
  BaseRecordDetailSnapshot,
  RecordCompanionRead,
} from '../definitions/recordDetailTypes';
import { settleCompanionRead } from './readRecordCompanions';

export interface UseRecordCompanionOptions<T> {
  /** 面板正在显示的记录快照。 */
  readonly snapshot: Readonly<ShallowRef<BaseRecordDetailSnapshot | null>>;
  /** 正在显示的记录现在的版本；就地编辑后会比快照里的新。 */
  readonly version: ComputedRef<number | null>;
  /** 随快照带来的读取结果。 */
  readonly fromSnapshot: (snapshot: BaseRecordDetailSnapshot) => RecordCompanionRead<T> | null;
  /** 当前可用的读取方法；数据源不支持时返回 undefined。 */
  readonly reader: () => ((containerId: string, rowId: string) => Promise<T>) | undefined;
}

/**
 * 一项附属内容（改动记录、任务说明）的显示值：跟着记录快照整体换，切行时不清空也不提前换。
 * 同一条记录自己又变了（就地改一格、提交审核意见）才单独重读，读完再替换，期间保留原内容。
 */
export function useRecordCompanion<T>(options: UseRecordCompanionOptions<T>) {
  // 重读结果记着它属于哪份快照：换了记录或整条重读后自动作废，不会盖到别的记录上。
  const reread = shallowRef<{
    readonly of: BaseRecordDetailSnapshot;
    readonly outcome: RecordCompanionRead<T>;
  } | null>(null);
  let generation = 0;

  async function refresh(): Promise<void> {
    const current = options.snapshot.value;
    const read = options.reader();
    if (!current || !read) return;
    const mine = ++generation;
    const outcome = await settleCompanionRead(read(current.containerId, current.rowId));
    if (mine === generation) reread.value = { of: current, outcome };
  }

  watch(
    () => [options.version.value, Boolean(options.reader())] as const,
    ([version]) => {
      const current = options.snapshot.value;
      if (!current) return;
      const covered = version === current.version && options.fromSnapshot(current) !== null;
      if (!covered) void refresh();
    }
  );
  onScopeDispose(() => {
    generation += 1;
  });

  const outcome = computed<RecordCompanionRead<T> | null>(() => {
    const current = options.snapshot.value;
    if (!current) return null;
    return reread.value?.of === current ? reread.value.outcome : options.fromSnapshot(current);
  });
  return { outcome, refresh };
}

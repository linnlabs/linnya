import { createTimer } from '@linnya/renderer-ui';
import type { BaseColumnOption } from '@plugin/base/shared';
import { getCurrentScope, nextTick, onScopeDispose, watch, type Ref } from 'vue';
import { findOptionByName } from '../functions/gridColumnMenu';

const DEFAULT_OPTION_SYNC_TIMEOUT_MS = 4_000;

/**
 * 等待列定义刷新并同步出新建选项的服务端稳定 ID。
 * 若宿主的列定义同步更新（例如开发页或测试替身），首轮或 nextTick 即直接命中；
 * 若宿主经异步通知重读布局，则监听列集合变化并在超时前返回新 ID。
 */
export async function waitForSyncedOptionId(params: {
  readonly getOptions: () => readonly BaseColumnOption[] | undefined;
  readonly watchSource: Ref<unknown>;
  readonly optionName: string;
  readonly timeoutMs?: number;
}): Promise<string | null> {
  const readId = (): string | null => {
    const matched = findOptionByName(params.getOptions(), params.optionName);
    return typeof matched?.id === 'string' && matched.id.length > 0 ? matched.id : null;
  };

  const immediate = readId();
  if (immediate) return immediate;

  await nextTick();
  const afterTick = readId();
  if (afterTick) return afterTick;

  return new Promise<string | null>(resolve => {
    let settled = false;
    const timer = createTimer();
    let stopWatch: (() => void) | null = null;

    const finish = (id: string | null) => {
      if (settled) return;
      settled = true;
      timer.cancel();
      stopWatch?.();
      stopWatch = null;
      resolve(id);
    };

    stopWatch = watch(
      params.watchSource,
      () => {
        const nextId = readId();
        if (nextId) finish(nextId);
      },
      { flush: 'post' }
    );

    timer.start(() => {
      finish(readId());
    }, params.timeoutMs ?? DEFAULT_OPTION_SYNC_TIMEOUT_MS);

    if (getCurrentScope()) {
      onScopeDispose(() => finish(null));
    }
  });
}

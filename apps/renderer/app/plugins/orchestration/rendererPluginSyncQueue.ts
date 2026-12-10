import { ref } from 'vue';

// 首次快照开始前，后端可以已经发布启用态。只有真正结算过快照的空队列才表示登记完成。
const pendingSnapshots = ref(0);
let tail: Promise<void> | undefined;

export function hasSettledRendererPluginRegistration(): boolean {
  return pendingSnapshots.value === 0 && tail !== undefined;
}

export function enqueueRendererPluginSync(sync: () => Promise<void>): Promise<void> {
  pendingSnapshots.value += 1;
  // 每个调用方收到自己的结果。中间快照失败时，已排队的后续登记仍然有效。
  const done = (tail ?? Promise.resolve()).then(sync).finally(() => {
    pendingSnapshots.value -= 1;
  });
  tail = done.catch(() => undefined);
  return done;
}

export function resetRendererPluginSyncQueueForTest(): void {
  tail = undefined;
  pendingSnapshots.value = 0;
}

import { errorToString, isRecord } from '@linnya/foundation';
import { useTimer } from '@linnya/renderer-ui';
import { onRendererPluginPush } from '@plugin/renderer/pluginPushClient';
import { computed, onBeforeMount, shallowRef, watch } from 'vue';
import type {
  BaseGenerationProgress,
  BaseRecoverableGenerationBatch,
} from '../../../shared/definitions/generation';
import { generationChanged } from '../../../shared/features/generation/messages';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';
import {
  computeGenerationBatchStats,
  formatGenerationFailureReason,
  type ActiveGenerationBatch,
  type BaseGrid,
  type BaseGridColumn,
  type BaseGridTableSource,
  type GridTranslateFn,
} from '../grid';

export function localizeGenerationProgress(
  progress: BaseGenerationProgress,
  translate: GridTranslateFn
): BaseGenerationProgress {
  return {
    ...progress,
    items: progress.items.map(item =>
      item.state === 'failed' && item.reason === 'image_shape_mismatch'
        ? { ...item, message: translate('base.grid.generation.failureImageShapeMismatch') }
        : item
    ),
  };
}

export function useRecoveredGeneration(
  table: () => BaseGridTableSource | undefined,
  columns: () => readonly BaseGridColumn[],
  grid: () => Pick<InstanceType<typeof BaseGrid>, 'getGenerationBannerBatch'> | null,
  translate: GridTranslateFn
) {
  const batches = shallowRef<readonly BaseRecoverableGenerationBatch[]>([]);
  const error = shallowRef('');
  const timer = useTimer();
  const native = () => grid()?.getGenerationBannerBatch();
  // 原网格的已停止横幅不会再次轮询。另一页继续或释放原句柄后，交由后端快照接管该横幅。
  const superseded = shallowRef<string>();
  let refresh: (() => Promise<void>) | undefined;
  onBeforeMount(() =>
    watch(
      () => table()?.source.generation?.listRecoverable && table()?.containerId,
      (id, _, cleanup) => {
        const list = table()?.source.generation?.listRecoverable;
        batches.value = [];
        error.value = '';
        superseded.value = undefined;
        if (!list || !id) return;
        let sequence = 0;
        const read = async () => {
          const request = ++sequence;
          try {
            const next = await list(id);
            if (request !== sequence) return;
            const local = native();
            if (
              local?.batchId &&
              local.progress.state === 'stopped' &&
              batches.value.some(b => b.batchId === local.batchId)
            ) {
              const remote = next.find(b => b.batchId === local.batchId);
              if (remote?.progress.state !== 'stopped') superseded.value = local.batchId;
            }
            batches.value = next;
            error.value = '';
          } catch (e) {
            if (request === sequence) error.value = errorToString(e);
          }
          if (
            request === sequence &&
            batches.value.some(
              b => b.progress.state === 'running' || b.progress.state === 'stopping'
            )
          )
            timer.start(read, 300);
        };
        const off = onRendererPluginPush(basePluginMeta.id, generationChanged, msg => {
          if (isRecord(msg) && msg.containerId === id) void read();
        });
        refresh = read;
        void read();
        cleanup(() => {
          sequence++;
          timer.cancel();
          off();
          refresh = undefined;
        });
      },
      { immediate: true }
    )
  );

  const hideNative = computed(() => {
    const local = native();
    if (!local) return false;
    return (
      (local.batchId != null && local.batchId === superseded.value) ||
      (!local.stats.isRunning &&
        batches.value.some(b => b.columnId === local.columnId && b.batchId !== local.batchId))
    );
  });
  const banners = computed(() =>
    batches.value
      .filter(b => hideNative.value || b.batchId !== native()?.batchId)
      .map(b => {
        const column = columns().find(col => col.id === b.columnId);
        const progress = localizeGenerationProgress(b.progress, translate);
        const stats = computeGenerationBatchStats(progress);
        const banner: ActiveGenerationBatch = {
          batchId: b.batchId,
          columnId: b.columnId,
          columnLabel: column?.label ?? translate('base.grid.generation.promptUnknownColumn'),
          kind: b.kind,
          isSample: b.scope.kind === 'sample' && Boolean(column && grid()),
          progress,
          stats,
          itemsByRowId: new Map(progress.items.map(item => [item.id, item])),
          notice: null,
          errorReason: stats.firstFailureReason,
          errorMessage: stats.firstFailureMessage,
          modelMissingKind: stats.failedModelMissingKind,
        };
        return { id: b.batchId, banner, column };
      })
  );
  async function act(id: string, action: 'stop' | 'resume' | 'retry' | 'release') {
    const target = table();
    const ops = target?.source.generation;
    const batch = batches.value.find(b => b.batchId === id);
    if (!target || !ops || !batch || (action !== 'release' && !batch.actions[action])) return;
    const update = refresh;
    try {
      // 继续与重试必须在本次用户点击中进入宿主确认；先查进度会丢失手势。
      const result =
        action === 'retry'
          ? await ops.retry(
              target.containerId,
              id,
              batch.progress.items.filter(item => item.state === 'failed').map(item => item.id)
            )
          : await ops[action](target.containerId, id);
      if (update !== refresh) return;
      await update?.();
      if (result?.status === 'invalid_request' || result?.status === 'user_interface_required')
        error.value =
          formatGenerationFailureReason(result.status, translate)?.text ?? result.status;
    } catch (e) {
      if (update === refresh) error.value = errorToString(e);
    }
  }
  return { banners, hideNative, error, act };
}

import { broadcastRendererPluginMessage } from '@plugin/backend/pluginRendererPush';
import type { BackendPluginRendererContext } from '@plugin/backend/pluginIpcRuntime';
import { Logger } from '@plugin/backend/workspaceRuntime';
import { rowChanged } from '../../shared/features/rowWindow/messages';
import { basePluginMeta } from '../../shared/manifest/basePlugin';
import type { BaseRowsFor } from '../features/rowWindow/runtime';

export function createRowSubscriptions() {
  const watches = new Map<string, () => void>();
  const logger = new Logger('BaseRows');
  function key(id: string, context?: BackendPluginRendererContext) {
    return JSON.stringify([context?.rendererSessionId, id]);
  }
  function register(
    id: string,
    context: BackendPluginRendererContext | undefined,
    subscribe: () => () => void
  ) {
    const token = key(id, context);
    if (watches.has(token)) return;
    const stop = subscribe();
    function release() {
      stop();
      watches.delete(token);
      context?.signal.removeEventListener('abort', release);
    }
    watches.set(token, release);
    context?.signal.addEventListener('abort', release, { once: true });
  }
  return {
    register,
    close() {
      for (const release of watches.values()) release();
    },
    release(id: string, context?: BackendPluginRendererContext) {
      watches.get(key(id, context))?.();
    },
    watch(
      runtime: ReturnType<BaseRowsFor>,
      containerId: string,
      id: string,
      context?: BackendPluginRendererContext
    ) {
      register(id, context, () => {
        return runtime.source.subscribeTable(
          containerId,
          event => {
            try {
              broadcastRendererPluginMessage(basePluginMeta.id, rowChanged, {
                subscriptionId: id,
                ...event,
              });
            } catch (error) {
              logger.error('行已提交，窗口通知投递失败', { containerId, error: String(error) });
            }
          },
          error => logger.error('窗口订阅失败', { containerId, error: String(error) })
        );
      });
    },
  };
}

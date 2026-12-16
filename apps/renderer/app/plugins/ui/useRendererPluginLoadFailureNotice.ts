import { onScopeDispose } from 'vue';
import { useNotificationStore } from '@/app/notification';
import { useLocalization } from '@app/localization';
import { RENDERER_PLUGIN_LOAD_MESSAGE_FALLBACKS } from '../definitions/rendererPluginLoadMessageCatalog';
import type { RendererPluginLoadMessageResolver } from '../definitions/rendererPluginLoadMessages';
import { useEnabledPluginsStore } from '../enabledPluginsStore';
import {
  buildRendererPluginLoadFailureMessage,
  summarizeRendererPluginLoadFailures,
} from '../functions/rendererPluginLoadFailurePresentation';
import {
  getRuntimeRendererPluginLoaderDiagnostics,
  subscribeRuntimeRendererPluginLoaderDiagnostics,
  type RuntimeRendererPluginLoaderDiagnostics,
} from '../loader/runtimeRendererPluginLoader';

/** 每轮只发布终态。同步成功要撤回上一轮的提示，不能误关用户的其他报错。 */
export function useRendererPluginLoadFailureNotice(retryLoad: () => Promise<void>): void {
  const { message } = useLocalization();
  const plugins = useEnabledPluginsStore();
  const notices = useNotificationStore();
  const pluginLoadMessage: RendererPluginLoadMessageResolver = (key, params) =>
    message(key, RENDERER_PLUGIN_LOAD_MESSAGE_FALLBACKS[key], params);
  let noticeId: number | undefined;

  async function retry() {
    try {
      await retryLoad();
    } catch (error) {
      console.error('[renderer-plugin-loader] retry-failed', error);
    }
  }

  function present(diagnostics: RuntimeRendererPluginLoaderDiagnostics) {
    if (diagnostics.status === 'running' || diagnostics.status === 'idle') return;
    if (noticeId !== undefined) notices.hide(noticeId);
    const summary = summarizeRendererPluginLoadFailures(diagnostics);
    if (!summary) return;
    const text = buildRendererPluginLoadFailureMessage(summary, {
      message: pluginLoadMessage,
      resolvePluginName: pluginId => plugins.states.find(state => state.meta.id === pluginId)?.meta.name ?? pluginId,
    });
    noticeId = notices.show(text, 'error', {
      persistent: true,
      action: { label: pluginLoadMessage('plugins.runtimeLoad.action.retry'), onClick: retry },
    });
  }

  present(getRuntimeRendererPluginLoaderDiagnostics());
  onScopeDispose(subscribeRuntimeRendererPluginLoaderDiagnostics(present));
}

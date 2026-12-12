/**
 * @file testRuntime.ts
 * @description 插件 backend 集成测试的 Host 组合入口。
 *
 * 中文说明：插件测试只能依赖这个窄入口，不能直接操作 Host 的 registry 全局状态。
 * 生产插件代码不得导入本模块；真实 App 运行态仍由应用组合根安装。
 */

import type { PluginHostTestRuntimeOptions } from '@linnya/plugin-host-contract/backend/testRuntime';
import {
  clearBackendRendererIntegrationPortForTesting,
  installBackendRendererIntegrationPort,
} from 'src/app-hosts/linnya/desktop-capabilities';
import { PLATFORM_PLUGIN_META } from 'src/app-hosts/linnya/plugin-registry/builtin/platform-meta';
import { backendPluginRegistry } from 'src/app-hosts/linnya/plugin-registry/registry';
import {
  clearPluginRuntimeStateForTests,
  setPluginRuntimeStateForTests,
} from 'src/app-hosts/linnya/plugin-registry/pluginRuntimeState';
import {
  clearWorkspaceMutationPublisherForTesting,
  installWorkspaceMutationPublisher,
} from 'src/features/workspace/orchestration/workspaceMutationPublisherRegistry';

const ignoreNotification = (): void => undefined;
let ownsRendererPush = false;

export type { PluginHostTestRuntimeOptions } from '@linnya/plugin-host-contract/backend/testRuntime';

export function installPluginHostTestRuntime(
  options: PluginHostTestRuntimeOptions,
): void {
  // 推送夹具在 reset 时清理自己登记的贡献，不能接管已有注册表。
  if (options.rendererPush && backendPluginRegistry.listMeta().length) {
    throw new Error('插件推送测试需要独立的空注册表');
  }
  setPluginRuntimeStateForTests(options);
  installWorkspaceMutationPublisher(ignoreNotification);
  if (options.rendererPush) {
    // 只装配推送需要的贡献，避免为测试启用 CLI、注册文档钩子或启动插件。
    const { meta, rendererPush } = options.rendererPush.plugin;
    installBackendRendererIntegrationPort({
      publishPluginRendererPush: options.rendererPush.publish,
      publishTranscriptionProgress: ignoreNotification,
      publishWorkspaceMutation: ignoreNotification,
      publishTodosChanged: ignoreNotification,
      publishPluginsChanged: ignoreNotification,
      publishPluginDataChanged: ignoreNotification,
      publishPluginInstallProgress: ignoreNotification,
      publishModelsChanged: ignoreNotification,
      publishConversationActivityChanged: ignoreNotification,
      publishScheduledTasksChanged: ignoreNotification,
    });
    ownsRendererPush = true;
    backendPluginRegistry.register({ meta: PLATFORM_PLUGIN_META });
    backendPluginRegistry.register({ meta, rendererPush });
  }
}

export function resetPluginHostTestRuntime(): void {
  if (ownsRendererPush) {
    clearBackendRendererIntegrationPortForTesting();
    backendPluginRegistry.clear();
    ownsRendererPush = false;
  }
  clearWorkspaceMutationPublisherForTesting();
  clearPluginRuntimeStateForTests();
}

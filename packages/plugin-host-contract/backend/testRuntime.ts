import type { PluginBackendContribution } from './pluginContribution';
import type { RendererPluginPushEnvelope } from './pluginRendererPush';

/**
 * 插件 backend 集成测试所需的最小 Host 运行态装配合同。
 *
 * 该入口只允许测试代码使用；生产 contribution 必须由真实 App composition 注入运行态。
 */
export interface PluginHostTestRuntimeOptions {
  readonly installedPluginIds?: readonly string[] | ReadonlySet<string>;
  readonly enabledPluginIds?: readonly string[] | ReadonlySet<string>;
  /** 仅登记被测插件的推送声明，保留 Host 对启用状态和通道的校验。 */
  readonly rendererPush?: {
    readonly plugin: Pick<PluginBackendContribution, 'meta' | 'rendererPush'>;
    readonly publish: (envelope: RendererPluginPushEnvelope) => void;
  };
}

export declare function installPluginHostTestRuntime(
  options: PluginHostTestRuntimeOptions,
): void;

export declare function resetPluginHostTestRuntime(): void;

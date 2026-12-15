import type {
  PerfSpanHandle,
  PerfSpanOptions,
  PluginPerfSampleInput,
  RendererPerfObservabilityPort,
} from '@linnya/plugin-host-contract/renderer/perfObservability';

export type * from '@linnya/plugin-host-contract/renderer/perfObservability';

const NOOP_SPAN: PerfSpanHandle = Object.freeze({
  markStart: null,
  end: () => null,
  cancel: () => undefined,
});

let port: RendererPerfObservabilityPort | null = null;

/** Host 组合根安装唯一性能观测端口；插件只消费下面的上报函数，不得自行安装。 */
export function registerRendererPerfObservabilityPort(value: RendererPerfObservabilityPort): () => void {
  port = value;
  return () => {
    if (port === value) {
      port = null;
    }
  };
}

export function clearRendererPerfObservabilityPortForTest(): void {
  port = null;
}

export function isRendererPerfObservabilityEnabled(): boolean {
  return port?.isEnabled() ?? false;
}

export function recordPluginPerfSample(pluginId: string, sample: PluginPerfSampleInput): void {
  port?.recordPluginSample(pluginId, sample);
}

export function markPluginPerf(pluginId: string, step: string): string | null {
  return port?.markPlugin(pluginId, step) ?? null;
}

export function measurePluginPerf(
  pluginId: string,
  step: string,
  startMark: string,
  endMark?: string,
  options?: PerfSpanOptions,
): number | null {
  return port?.measurePlugin(pluginId, step, startMark, endMark, options) ?? null;
}

export function startPluginPerfSpan(
  pluginId: string,
  step: string,
  options?: PerfSpanOptions,
): PerfSpanHandle {
  return port?.startPluginSpan(pluginId, step, options) ?? NOOP_SPAN;
}

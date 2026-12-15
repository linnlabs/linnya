import { registerRendererPlugin, unregisterRendererPluginContribution } from '../registry';
import { platformRendererPlugin } from './platform.renderer';
import { installBuiltinRendererPluginPorts } from './installBuiltinRendererPluginPorts';

let registered = false;
let disposeBuiltinPorts: (() => void) | null = null;

export function ensureBuiltinRendererPluginsRegistered(): void {
  if (registered) return;
  const disposePorts = installBuiltinRendererPluginPorts();
  try {
    registerRendererPlugin(platformRendererPlugin);
  } catch (error) {
    disposePorts();
    throw error;
  }
  disposeBuiltinPorts = disposePorts;
  registered = true;
}

export function disposeBuiltinRendererPlugins(): void {
  if (!registered) return;
  registered = false;
  unregisterRendererPluginContribution(platformRendererPlugin.meta.id, platformRendererPlugin);
  const disposePorts = disposeBuiltinPorts;
  disposeBuiltinPorts = null;
  disposePorts?.();
}

if (import.meta.hot) {
  // 正常路径由 Vite 启动热更新插件先整页重载；若模块仍经 HMR 失效替换，先按产品生命周期注销端口与内置插件，避免新旧单例混用或重复注册。
  import.meta.hot.dispose(() => {
    disposeBuiltinRendererPlugins();
  });
}

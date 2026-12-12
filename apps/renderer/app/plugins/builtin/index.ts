import { registerRendererPlugin } from '../registry';
import { platformRendererPlugin } from './platform.renderer';
import { installBuiltinRendererPluginPorts } from './installBuiltinRendererPluginPorts';

let registered = false;

export function ensureBuiltinRendererPluginsRegistered(): void {
  if (registered) return;
  installBuiltinRendererPluginPorts();
  registerRendererPlugin(platformRendererPlugin);
  registered = true;
}

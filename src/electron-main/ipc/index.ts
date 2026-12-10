/**
 * @file src/electron-main/ipc/index.ts
 * @description 统一注册所有IPC处理器模块。
 */
import { registerAllHandlers } from './handlers/index.ts';
import type { ApiPortProvider } from './handlers/system/api-port-ipc';
import { registerWindowHandlers } from './window-handlers.ts';
import { registerExportHandlers } from './export-handlers.ts';

/**
 * 注册应用中所有的 IPC 监听器。
 * 这是所有 IPC 模块的统一入口点。
 */
export function registerIpcHandlers(apiPortProvider: ApiPortProvider): void {
  registerAllHandlers(apiPortProvider);
  registerWindowHandlers();
  registerExportHandlers();
}

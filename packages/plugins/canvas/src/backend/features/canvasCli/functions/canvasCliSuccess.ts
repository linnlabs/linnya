import type { BackendPluginCliResult } from '@plugin/backend/pluginCli';

/** 普通返回与事务提交后的提前交付使用相同的 CLI 编码。 */
export function canvasCliSuccess(data: unknown): BackendPluginCliResult {
  return { exitCode: 0, stdout: JSON.stringify(data) + '\n', stderr: '' };
}

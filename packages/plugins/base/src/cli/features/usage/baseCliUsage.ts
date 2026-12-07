import type { BackendPluginCliResult } from '@plugin/backend/pluginCli';

/** 两个入口共用同一份帮助，骨架阶段没有可申请数据权限的命令。 */
export function baseCliUsage(argv: readonly string[]): BackendPluginCliResult {
  const usage = 'linnya-base [--help]\n当前版本仅支持在工作区打开空表。\n';
  if (argv.length === 0 || (argv.length === 1 && argv[0] === '--help')) {
    return { exitCode: 0, stdout: usage, stderr: '' };
  }
  return { exitCode: 2, stdout: '', stderr: usage };
}

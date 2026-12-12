/**
 * 统一 `performance.mark` / `performance.measure` 命名约定。
 *
 * 格式：`linnya:<owner>:<step>`
 * - 固定命名空间：`linnya`
 * - `<owner>`（谁）：Host 域用小写短横线（如 `startup`、`surface-prep`、`conversation`、`layout`、`settings`），
 *   插件统一用 `plugin.<pluginId>`（如 `plugin.canvas`、`plugin.slides`、`plugin.base`）。
 * - `<step>`（哪一步）：小写字母开头，允许字母、数字、`-` 与 `.` 分段（如 `theme-applied`、`history-load.ready`）。
 */

export const PERF_MARK_NAMESPACE = 'linnya' as const;
export const PLUGIN_PERF_OWNER_PREFIX = 'plugin.' as const;

const HOST_OWNER_PATTERN = /^[a-z][a-z0-9-]*$/u;
const PLUGIN_ID_PATTERN = /^[a-z][a-z0-9-]*$/u;
const PLUGIN_OWNER_PATTERN = /^plugin\.[a-z][a-z0-9-]*$/u;
const STEP_PATTERN = /^[a-z][a-z0-9.-]*$/u;

export interface ParsedPerfMarkName {
  readonly owner: string;
  readonly step: string;
}

export function formatPluginPerfOwner(pluginId: string): string {
  if (!PLUGIN_ID_PATTERN.test(pluginId)) {
    throw new Error(`[perfObservability] 非法插件 ID，无法生成性能 owner: ${pluginId}`);
  }
  return `${PLUGIN_PERF_OWNER_PREFIX}${pluginId}`;
}

export function isValidPerfOwner(owner: string): boolean {
  return HOST_OWNER_PATTERN.test(owner) || PLUGIN_OWNER_PATTERN.test(owner);
}

export function isValidPerfStep(step: string): boolean {
  return STEP_PATTERN.test(step) && !step.endsWith('.') && !step.includes('..');
}

export function formatPerfMarkName(owner: string, step: string): string {
  if (!isValidPerfOwner(owner)) {
    throw new Error(`[perfObservability] 非法性能 owner: ${owner}`);
  }
  if (!isValidPerfStep(step)) {
    throw new Error(`[perfObservability] 非法性能 step: ${step}`);
  }
  return `${PERF_MARK_NAMESPACE}:${owner}:${step}`;
}

export function parsePerfMarkName(name: string): ParsedPerfMarkName | null {
  const segments = name.split(':');
  if (segments.length !== 3 || segments[0] !== PERF_MARK_NAMESPACE) return null;
  const [, owner, step] = segments;
  if (!owner || !step || !isValidPerfOwner(owner) || !isValidPerfStep(step)) return null;
  return { owner, step };
}

export function isValidPerfMarkName(name: string): boolean {
  return parsePerfMarkName(name) !== null;
}

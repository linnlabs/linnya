/**
 * 主进程仅在探针模式（LINNYA_PROBE_WINDOW）或显式开启本地观测（LINNYA_PERF_OBSERVABILITY=1）时
 * 向渲染进程追加该窗口参数；正式版不传，渲染端据此判断只读收集口是否启用。
 */
export const PERF_OBSERVABILITY_WINDOW_ARGUMENT = '--linnya-perf-observability';

export function shouldEnablePerfObservabilityForWindow(
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  return Boolean(env.LINNYA_PROBE_WINDOW?.trim()) || env.LINNYA_PERF_OBSERVABILITY === '1';
}

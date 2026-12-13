import { evaluateRendererUiCompatibility } from '@app/schemas';
import { createTimer } from '@linnya/renderer-ui';
import { RENDERER_UI_VERSION } from '@linnya/renderer-ui/version';
import { syncLocalFileLinks } from '../orchestration/localFileLinks';
import { enqueueRendererPluginSync } from '../orchestration/rendererPluginSyncQueue';
import type { RendererPluginContribution } from '../types';
import {
  activateRendererPlugin,
  deactivateRendererPlugin,
  describeRendererPluginRegistryForDiagnostics,
  getRendererPluginContribution,
  hasRendererPlugin,
  listActiveRendererPluginIds,
  registerRendererPlugin,
  unregisterRendererPluginContribution,
} from '../registry';
import { isRecord } from '@linnya/foundation';
import { startPerfSpan } from '@/shared/observability';
import { readRendererPluginContribution } from '../functions/readRendererPluginContribution';
import type { RendererPluginEntry } from '../definitions/runtimeRendererPluginEntry';
import type {
  RendererPluginLoadDiagnostics,
  RendererPluginSyncDiagnostics,
  RendererPluginSyncFailureDiagnostics,
} from '../definitions/rendererPluginLoaderDiagnostics';
import {
  describeRendererPluginContribution,
  describeRendererPluginEntry,
  describeRendererPluginError,
  describeRendererPluginHostModules,
  describeRendererPluginModuleExports,
  describeUnknownRendererEntriesResult,
  getRuntimeRendererPluginLoaderDiagnostics,
  hasActivePluginInRegistrySnapshot,
  hasPluginInRegistrySnapshot,
  logRendererPluginLoadStep,
  publishRendererPluginLoaderDiagnostics,
  rendererPluginLoaderLogPrefix,
  setRendererPluginLoaderDiagnostics,
  summarizeRendererPluginEntry,
  summarizeRendererPluginError,
  summarizeRendererRegistry,
} from '../orchestration/rendererPluginLoaderDiagnostics';

export type {
  RendererPluginSyncDiagnostics,
  RendererPluginSyncFailureDiagnostics,
  RendererPluginSyncFailureReason,
  RuntimeRendererPluginLoaderDiagnostics,
} from '../definitions/rendererPluginLoaderDiagnostics';
export {
  getRuntimeRendererPluginLoaderDiagnostics,
  subscribeRuntimeRendererPluginLoaderDiagnostics,
} from '../orchestration/rendererPluginLoaderDiagnostics';

/**
 * 单个插件入口 import 的最长等待时间。生产态入口是本地 plugin:// 文件，正常亚秒级完成；
 * 开发态入口是 Vite /@fs/ 源码，首次访问要转换整棵插件源码图，冷缓存下可能还要等依赖预构建，
 * 实测通常在数秒到十余秒。取 30 秒给开发态冷启动留足余量，同时保证永不 settle 的 import
 * 不会无限堵住后续入口、App 启动链和 loader 串行队列。
 */
export const RENDERER_PLUGIN_ENTRY_IMPORT_TIMEOUT_MS = 30_000;

type RendererEntriesResult =
  | { readonly success: true; readonly data: readonly RendererPluginEntry[] }
  | { readonly success: false; readonly error?: string };

export interface RuntimeRendererPluginLoaderOptions {
  readonly rendererEntriesApi?: () => Promise<unknown>;
  readonly importEntry?: (entryUrl: string) => Promise<unknown>;
  readonly installHostModules?: () => void | Promise<void>;
  /** 测试注入；默认 {@link RENDERER_PLUGIN_ENTRY_IMPORT_TIMEOUT_MS}。 */
  readonly importTimeoutMs?: number;
}

export class RendererPluginEntryImportTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(pluginId: string, version: string, timeoutMs: number) {
    super(`renderer 插件入口导入超时（${timeoutMs}ms）: ${pluginId}@${version}`);
    this.name = 'RendererPluginEntryImportTimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

let rendererPluginLoaderRunId = 0;

function isRendererPluginEntry(value: unknown): value is RendererPluginEntry {
  if (!isRecord(value)) return false;
  return typeof value.pluginId === 'string' &&
    typeof value.version === 'string' &&
    typeof value.rendererUiRange === 'string' &&
    typeof value.entryUrl === 'string' &&
    (value.localFileLinksAdmission === undefined || typeof value.localFileLinksAdmission === 'string') &&
    (value.applicationSurfaceSlot === undefined || value.applicationSurfaceSlot === 'knowledge-base') &&
    (value.requestedApplicationSurfaceSlot === undefined || value.requestedApplicationSurfaceSlot === 'knowledge-base') &&
    Array.isArray(value.cssUrls) &&
    value.cssUrls.every((item) => typeof item === 'string');
}

function parseRendererEntriesResult(value: unknown): RendererEntriesResult {
  if (!isRecord(value)) {
    return { success: false, error: 'renderer 插件入口返回值不是对象' };
  }
  if (value.success !== true) {
    return {
      success: false,
      error: typeof value.error === 'string' ? value.error : 'renderer 插件入口读取失败',
    };
  }
  if (!Array.isArray(value.data) || !value.data.every(isRendererPluginEntry)) {
    return { success: false, error: 'renderer 插件入口结构不符合约定' };
  }
  return { success: true, data: value.data };
}

function assertRendererUiCompatibility(entry: RendererPluginEntry): void {
  const result = evaluateRendererUiCompatibility(RENDERER_UI_VERSION, entry.rendererUiRange);
  if (result.compatible) return;

  if (result.reason === 'invalid-host-version') {
    throw new Error(`Host Renderer UI 版本无效: ${result.hostVersion}`);
  }
  if (result.reason === 'invalid-range') {
    throw new Error(
      `${entry.pluginId}@${entry.version} 的 compat.rendererUi 无效: ${result.range}`,
    );
  }
  throw new Error(
    `${entry.pluginId}@${entry.version} 要求 Renderer UI ${result.range}，当前为 ${result.hostVersion}`,
  );
}

function ensureCssLink(pluginId: string, href: string): void {
  const existingLinks = Array.from(document.querySelectorAll('link[data-linnya-plugin-css]'));
  for (const existing of existingLinks) {
    if (existing instanceof HTMLLinkElement && existing.dataset.linnyaPluginCss === href) {
      existing.dataset.linnyaPluginId = pluginId;
      return;
    }
  }

  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.dataset.linnyaPluginCss = href;
  link.dataset.linnyaPluginId = pluginId;
  document.head.appendChild(link);
}

function removeCssLinksForPlugin(pluginId: string): void {
  const existingLinks = Array.from(document.querySelectorAll('link[data-linnya-plugin-css]'));
  for (const existing of existingLinks) {
    if (existing instanceof HTMLLinkElement && existing.dataset.linnyaPluginId === pluginId) {
      existing.remove();
    }
  }
}

async function importRuntimeRendererPluginEntry(entryUrl: string): Promise<unknown> {
  return import(/* @vite-ignore */ entryUrl);
}

/**
 * 等待入口 import，超时即放弃这次等待并报错。超时后迟到的模块结果被丢弃，不会再注册；
 * 用户重试会走新一轮同步。
 */
function importRendererPluginEntryWithTimeout(
  entry: RendererPluginEntry,
  importEntry: (entryUrl: string) => Promise<unknown>,
  timeoutMs: number,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = createTimer();
    timer.start(() => {
      reject(new RendererPluginEntryImportTimeoutError(entry.pluginId, entry.version, timeoutMs));
    }, timeoutMs);
    Promise.resolve()
      .then(() => importEntry(entry.entryUrl))
      .then(
        (moduleExports) => {
          timer.cancel();
          resolve(moduleExports);
        },
        (error: unknown) => {
          timer.cancel();
          reject(error);
        },
      );
  });
}

async function installRuntimeRendererPluginHostModules(): Promise<void> {
  const { installRendererPluginHostModules } = await import('./hostModuleProvider');
  installRendererPluginHostModules();
}

type PrefetchedPluginImport = Promise<
  | { readonly ok: true; readonly moduleExports: unknown }
  | { readonly ok: false; readonly error: unknown }
>;

async function loadRendererPluginEntry(
  entry: RendererPluginEntry,
  importEntry: (entryUrl: string) => Promise<unknown>,
  importTimeoutMs: number,
  diagnostics: RendererPluginLoadDiagnostics,
  prefetchedImport?: PrefetchedPluginImport,
): Promise<RendererPluginContribution | null> {
  if (hasRendererPlugin(entry.pluginId)) {
    const contribution = getRendererPluginContribution(entry.pluginId);
    diagnostics.phase = 'reuse-existing';
    diagnostics.contribution = contribution ? describeRendererPluginContribution(contribution) : null;
    logRendererPluginLoadStep('reuse-existing', entry, {
      registryBefore: diagnostics.registryBefore,
      contribution: diagnostics.contribution,
    });
    return null;
  }

  diagnostics.phase = 'import-start';
  logRendererPluginLoadStep('import-start', entry, {
    registryBefore: diagnostics.registryBefore,
  });
  let moduleExports: unknown;
  if (prefetchedImport) {
    const settled = await prefetchedImport;
    if (!settled.ok) {
      throw settled.error;
    }
    moduleExports = settled.moduleExports;
  } else {
    moduleExports = await importRendererPluginEntryWithTimeout(entry, importEntry, importTimeoutMs);
  }
  diagnostics.phase = 'import-success';
  diagnostics.moduleExports = describeRendererPluginModuleExports(moduleExports);
  logRendererPluginLoadStep('import-success', entry, {
    moduleExports: diagnostics.moduleExports,
  });

  diagnostics.phase = 'contribution-validate';
  const contribution = readRendererPluginContribution(moduleExports);
  if (!contribution) {
    throw new Error(`renderer 插件未导出 contribution: ${entry.pluginId}@${entry.version}`);
  }
  if (contribution.meta.id !== entry.pluginId) {
    throw new Error(
      `renderer 插件 contribution id 与入口不一致: entry=${entry.pluginId}, contribution=${contribution.meta.id}`,
    );
  }
  diagnostics.phase = 'contribution-validated';
  diagnostics.contribution = describeRendererPluginContribution(contribution);
  logRendererPluginLoadStep('contribution-validated', entry, {
    contribution: diagnostics.contribution,
  });

  diagnostics.phase = 'register-start';
  logRendererPluginLoadStep('register-start', entry, {
    registryBeforeRegister: describeRendererPluginRegistryForDiagnostics(),
  });
  registerRendererPlugin(contribution, { applicationSurfaceSlot: entry.applicationSurfaceSlot });
  diagnostics.phase = 'register-success';
  logRendererPluginLoadStep('register-success', entry, {
    registryAfterRegister: describeRendererPluginRegistryForDiagnostics(),
  });
  return contribution;
}

async function syncActiveRendererPluginEntries(
  entries: readonly RendererPluginEntry[],
  importEntry: (entryUrl: string) => Promise<unknown>,
  importTimeoutMs: number,
): Promise<RendererPluginSyncDiagnostics> {
  const desiredPluginIds = new Set(entries.map((entry) => entry.pluginId));
  const deactivatedPluginIds: string[] = [];
  const failures: RendererPluginSyncFailureDiagnostics[] = [];
  for (const activePluginId of listActiveRendererPluginIds()) {
    if (!desiredPluginIds.has(activePluginId)) {
      console.info(`${rendererPluginLoaderLogPrefix} deactivate-stale-start`, {
        pluginId: activePluginId,
        registryBeforeDeactivate: describeRendererPluginRegistryForDiagnostics(),
      });
      await deactivateRendererPlugin(activePluginId);
      removeCssLinksForPlugin(activePluginId);
      deactivatedPluginIds.push(activePluginId);
      console.info(`${rendererPluginLoaderLogPrefix} deactivate-stale-success`, {
        pluginId: activePluginId,
        registryAfterDeactivate: describeRendererPluginRegistryForDiagnostics(),
      });
    }
  }

  // 先为本轮全部需新加载且通过兼容性准入的插件并发发起入口 import（并行化底层协议读盘与 V8 后台解析），
  // 下方循环仍严格按 entries 顺序执行校验、注册、样式注入与激活，保持确定性顺序和单插件失败隔离。
  const prefetchedImports = new Map<string, PrefetchedPluginImport>();
  for (const entry of entries) {
    if (hasRendererPlugin(entry.pluginId) || prefetchedImports.has(entry.pluginId)) continue;
    try {
      assertRendererUiCompatibility(entry);
    } catch {
      continue;
    }
    const pending: PrefetchedPluginImport = importRendererPluginEntryWithTimeout(entry, importEntry, importTimeoutMs)
      .then(
        (moduleExports) => ({ ok: true as const, moduleExports }),
        (error: unknown) => ({ ok: false as const, error }),
      );
    prefetchedImports.set(entry.pluginId, pending);
  }

  for (const entry of entries) {
    let loadedContribution: RendererPluginContribution | null = null;
    const diagnostics: RendererPluginLoadDiagnostics = {
      phase: 'entry-start',
      entry: describeRendererPluginEntry(entry),
      registryBefore: describeRendererPluginRegistryForDiagnostics(),
      moduleExports: {
        exportType: 'not-imported',
        exportKeys: [],
        hasRendererPlugin: false,
        hasDefault: false,
        rendererPluginLooksLikeContribution: false,
        defaultLooksLikeContribution: false,
      },
      contribution: null,
    };
    try {
      diagnostics.phase = 'compatibility-admission';
      assertRendererUiCompatibility(entry);
      logRendererPluginLoadStep('compatibility-admission', entry, {
        hostRendererUiVersion: RENDERER_UI_VERSION,
      });
      loadedContribution = await loadRendererPluginEntry(
        entry,
        importEntry,
        importTimeoutMs,
        diagnostics,
        prefetchedImports.get(entry.pluginId),
      );
      const stylesheets = entry.cssUrls.length > 0
        ? entry.cssUrls
        : loadedContribution?.stylesheets ?? getRendererPluginContribution(entry.pluginId)?.stylesheets ?? [];
      diagnostics.phase = 'css-inject';
      logRendererPluginLoadStep('css-inject', entry, {
        stylesheets,
        stylesheetSource: entry.cssUrls.length > 0 ? 'runtime-entry' : 'contribution',
      });
      for (const cssUrl of stylesheets) {
        ensureCssLink(entry.pluginId, cssUrl);
      }
      diagnostics.phase = 'activate-start';
      logRendererPluginLoadStep('activate-start', entry, {
        registryBeforeActivate: describeRendererPluginRegistryForDiagnostics(),
      });
      await activateRendererPlugin(entry.pluginId);
      const loadedVersion = getRendererPluginContribution(entry.pluginId)?.meta.version;
      syncLocalFileLinks(entry.pluginId, loadedVersion === entry.version ? entry.localFileLinksAdmission : undefined);
      diagnostics.phase = 'activate-success';
      logRendererPluginLoadStep('activate-success', entry, {
        registryAfterActivate: describeRendererPluginRegistryForDiagnostics(),
      });
    } catch (error) {
      syncLocalFileLinks(entry.pluginId);
      removeCssLinksForPlugin(entry.pluginId);
      if (loadedContribution) {
        unregisterRendererPluginContribution(entry.pluginId, loadedContribution);
      }
      const registryAfterCleanup = describeRendererPluginRegistryForDiagnostics();
      const failure: RendererPluginSyncFailureDiagnostics = {
        entry: diagnostics.entry,
        phase: diagnostics.phase,
        reason: error instanceof RendererPluginEntryImportTimeoutError ? 'import-timeout' : 'error',
        moduleExports: diagnostics.moduleExports,
        contribution: diagnostics.contribution,
        registryBefore: diagnostics.registryBefore,
        registryAfterCleanup,
        registeredBefore: hasPluginInRegistrySnapshot(diagnostics.registryBefore, entry.pluginId),
        activeBefore: hasActivePluginInRegistrySnapshot(diagnostics.registryBefore, entry.pluginId),
        registeredAfterCleanup: hasPluginInRegistrySnapshot(registryAfterCleanup, entry.pluginId),
        activeAfterCleanup: hasActivePluginInRegistrySnapshot(registryAfterCleanup, entry.pluginId),
        error: describeRendererPluginError(error),
      };
      failures.push(failure);
      console.error(`${rendererPluginLoaderLogPrefix} sync-failed-summary`, {
        pluginId: entry.pluginId,
        version: entry.version,
        phase: failure.phase,
        reason: failure.reason,
        sourceKind: failure.entry.sourceKind,
        entryUrl: entry.entryUrl,
        pluginDir: failure.entry.pluginDir,
        entryPath: failure.entry.entryPath,
        error: summarizeRendererPluginError(failure.error),
        moduleExports: failure.moduleExports,
        registeredBefore: failure.registeredBefore,
        registeredAfterCleanup: failure.registeredAfterCleanup,
        activeAfterCleanup: failure.activeAfterCleanup,
      });
      console.error(`${rendererPluginLoaderLogPrefix} sync-failed`, failure);
    }
  }

  return {
    processedPluginIds: entries.map((entry) => entry.pluginId),
    deactivatedPluginIds,
    failures,
  };
}

async function syncRuntimeRendererPlugins(options: RuntimeRendererPluginLoaderOptions): Promise<void> {
  const runId = rendererPluginLoaderRunId + 1;
  rendererPluginLoaderRunId = runId;
  const span = startPerfSpan('startup', 'plugin-registration', {
    details: { runId },
  });
  setRendererPluginLoaderDiagnostics({
    runId,
    status: 'running',
    startedAt: new Date().toISOString(),
    completedAt: null,
    hostModules: null,
    registryBeforeEntriesApi: null,
    entries: [],
    registryAfterSync: null,
    sync: null,
    error: null,
  });
  publishRendererPluginLoaderDiagnostics();
  try {
    await syncRendererPluginSnapshot(options, runId);
    const diagnostics = getRuntimeRendererPluginLoaderDiagnostics();
    span.end({
      status: diagnostics.status,
      entryCount: diagnostics.entries.length,
    });
  } catch (error) {
    // 入口列表或宿主模块本身也可能拒绝，文档类型查询需要看到这轮登记的终态。
    setRendererPluginLoaderDiagnostics({
      ...getRuntimeRendererPluginLoaderDiagnostics(),
      status: 'failed',
      completedAt: new Date().toISOString(),
      error: describeRendererPluginError(error),
    });
    publishRendererPluginLoaderDiagnostics();
    span.end({ status: 'failed' });
    throw error;
  }
}

async function syncRendererPluginSnapshot(options: RuntimeRendererPluginLoaderOptions, runId: number): Promise<void> {
  const rendererEntriesApi = options.rendererEntriesApi ?? window.electronAPI?.plugins?.rendererEntries;
  if (!rendererEntriesApi) {
    const hostModules = describeRendererPluginHostModules();
    const registry = describeRendererPluginRegistryForDiagnostics();
    setRendererPluginLoaderDiagnostics({
      ...getRuntimeRendererPluginLoaderDiagnostics(),
      hostModules,
      registryBeforeEntriesApi: registry,
    });
    console.error(`${rendererPluginLoaderLogPrefix} renderer-entries-api-missing`, { hostModules, registry });
    throw new Error(`${rendererPluginLoaderLogPrefix} renderer 插件入口 API 不可用`);
  }

  const registryBeforeEntriesApi = describeRendererPluginRegistryForDiagnostics();
  console.info(`${rendererPluginLoaderLogPrefix} renderer-entries-api-start`, {
    registryBeforeEntriesApi,
  });
  setRendererPluginLoaderDiagnostics({
    ...getRuntimeRendererPluginLoaderDiagnostics(),
    registryBeforeEntriesApi,
  });
  publishRendererPluginLoaderDiagnostics();

  // 宿主模块装载（Renderer 动态 import）与入口清单读取（Main IPC）彼此独立，并行执行避免串行等待；
  // 仍保证在任意插件入口 import 启动前宿主模块已完全就位。
  const hostModulesPromise = Promise.resolve().then(() => (
    options.installHostModules ?? installRuntimeRendererPluginHostModules
  )());
  const entriesPromise = Promise.resolve().then(() => rendererEntriesApi());
  const [, rawResult] = await Promise.all([hostModulesPromise, entriesPromise]);

  const hostModules = describeRendererPluginHostModules();
  console.info(`${rendererPluginLoaderLogPrefix} host-modules-installed`, hostModules);
  setRendererPluginLoaderDiagnostics({
    ...getRuntimeRendererPluginLoaderDiagnostics(),
    hostModules,
  });
  publishRendererPluginLoaderDiagnostics();
  const result = parseRendererEntriesResult(rawResult);
  if (!result.success) {
    console.error(`${rendererPluginLoaderLogPrefix} renderer-entries-invalid`, {
      error: result.error,
      result: describeUnknownRendererEntriesResult(rawResult),
      hostModules: describeRendererPluginHostModules(),
      registry: describeRendererPluginRegistryForDiagnostics(),
    });
    throw new Error(result.error ?? 'renderer 插件入口读取失败');
  }

  const importEntry = options.importEntry ?? importRuntimeRendererPluginEntry;
  const entries = result.data.map(describeRendererPluginEntry);
  setRendererPluginLoaderDiagnostics({
    ...getRuntimeRendererPluginLoaderDiagnostics(),
    entries,
  });
  publishRendererPluginLoaderDiagnostics();
  console.info(`${rendererPluginLoaderLogPrefix} renderer-entries-resolved`, {
    runId,
    entryCount: entries.length,
    entries: entries.map(summarizeRendererPluginEntry),
    hostModules: describeRendererPluginHostModules(),
    registryBeforeSync: summarizeRendererRegistry(describeRendererPluginRegistryForDiagnostics()),
  });
  const sync = await syncActiveRendererPluginEntries(
    result.data,
    importEntry,
    options.importTimeoutMs ?? RENDERER_PLUGIN_ENTRY_IMPORT_TIMEOUT_MS,
  );
  const registryAfterSync = describeRendererPluginRegistryForDiagnostics();
  setRendererPluginLoaderDiagnostics({
    ...getRuntimeRendererPluginLoaderDiagnostics(),
    status: sync.failures.length > 0 ? 'failed' : 'success',
    completedAt: new Date().toISOString(),
    registryAfterSync,
    sync,
    error: sync.failures[0]?.error ?? null,
  });
  publishRendererPluginLoaderDiagnostics();
  console.info(`${rendererPluginLoaderLogPrefix} sync-complete`, {
    runId,
    activePluginIds: listActiveRendererPluginIds(),
    failureCount: sync.failures.length,
    failures: sync.failures.map((failure) => ({
      pluginId: failure.entry.pluginId,
      version: failure.entry.version,
      phase: failure.phase,
      reason: failure.reason,
      sourceKind: failure.entry.sourceKind,
      entryUrl: failure.entry.entryUrl,
      error: summarizeRendererPluginError(failure.error),
    })),
    registryAfterSync: summarizeRendererRegistry(registryAfterSync),
  });
}

/**
 * Renderer 插件注册表是进程内单一可变资源，每次同步必须完整观察并提交一个入口快照。
 * 串行队列保留每次同步，确保“安装后立即卸载”等后续快照不会被 single-flight 合并丢失；
 * 前一次失败只反馈给对应调用方，不会阻断后续同步。
 */
export function loadRuntimeRendererPlugins(options: RuntimeRendererPluginLoaderOptions = {}): Promise<void> {
  return enqueueRendererPluginSync(() => syncRuntimeRendererPlugins(options));
}

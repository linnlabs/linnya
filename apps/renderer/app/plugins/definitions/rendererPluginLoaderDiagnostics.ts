import type { describeRendererPluginRegistryForDiagnostics } from '../registry';

export type RendererPluginSyncFailureReason = 'import-timeout' | 'error';

export type RendererPluginLoadPhase =
  | 'entry-start'
  | 'compatibility-admission'
  | 'reuse-existing'
  | 'import-start'
  | 'import-success'
  | 'contribution-validate'
  | 'contribution-validated'
  | 'register-start'
  | 'register-success'
  | 'css-inject'
  | 'activate-start'
  | 'activate-success';

export interface RendererPluginEntryDiagnostics {
  readonly pluginId: string;
  readonly version: string;
  readonly rendererUiRange: string;
  readonly entryUrl: string;
  readonly cssUrls: readonly string[];
  readonly cssCount: number;
  readonly sourceKind: string | null;
  readonly pluginDir: string | null;
  readonly entryPath: string | null;
}

export interface RendererPluginModuleExportDiagnostics {
  readonly exportType: string;
  readonly exportKeys: readonly string[];
  readonly hasRendererPlugin: boolean;
  readonly hasDefault: boolean;
  readonly rendererPluginLooksLikeContribution: boolean;
  readonly defaultLooksLikeContribution: boolean;
}

export interface RendererPluginContributionDiagnostics {
  readonly meta: {
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly builtin?: boolean;
  };
  readonly documentTypes: readonly {
    readonly nodeType: string;
    readonly activeDocumentType: string;
    readonly fileSessionType?: string;
    readonly createRequestType: string;
    readonly label: string;
  }[];
  readonly toolCards: readonly string[];
  readonly documentActionMenus: readonly string[];
  readonly documentRuntimeLoaders: readonly string[];
  readonly conversationAgentChoices: readonly string[];
  readonly conversationInput: {
    readonly referenceKinds: readonly string[];
    readonly referenceProviders: readonly string[];
    readonly accessories: readonly string[];
  } | null;
  readonly subrunWorkers: readonly string[];
  readonly stylesheets: readonly string[];
}

export interface RendererPluginLoadDiagnostics {
  phase: RendererPluginLoadPhase;
  readonly entry: RendererPluginEntryDiagnostics;
  readonly registryBefore: ReturnType<typeof describeRendererPluginRegistryForDiagnostics>;
  moduleExports: RendererPluginModuleExportDiagnostics;
  contribution: RendererPluginContributionDiagnostics | null;
}

export interface RendererPluginSyncFailureDiagnostics {
  readonly entry: RendererPluginEntryDiagnostics;
  readonly phase: RendererPluginLoadPhase;
  readonly reason: RendererPluginSyncFailureReason;
  readonly moduleExports: RendererPluginModuleExportDiagnostics;
  readonly contribution: RendererPluginContributionDiagnostics | null;
  readonly registryBefore: ReturnType<typeof describeRendererPluginRegistryForDiagnostics>;
  readonly registryAfterCleanup: ReturnType<typeof describeRendererPluginRegistryForDiagnostics>;
  readonly registeredBefore: boolean;
  readonly activeBefore: boolean;
  readonly registeredAfterCleanup: boolean;
  readonly activeAfterCleanup: boolean;
  readonly error: Record<string, unknown>;
}

export interface RendererPluginSyncDiagnostics {
  readonly processedPluginIds: readonly string[];
  readonly deactivatedPluginIds: readonly string[];
  readonly failures: readonly RendererPluginSyncFailureDiagnostics[];
}

export interface RuntimeRendererPluginLoaderDiagnostics {
  readonly runId: number;
  readonly status: 'idle' | 'running' | 'success' | 'failed';
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly hostModules: Record<string, unknown> | null;
  readonly registryBeforeEntriesApi: ReturnType<typeof describeRendererPluginRegistryForDiagnostics> | null;
  readonly entries: readonly RendererPluginEntryDiagnostics[];
  readonly registryAfterSync: ReturnType<typeof describeRendererPluginRegistryForDiagnostics> | null;
  readonly sync: RendererPluginSyncDiagnostics | null;
  readonly error: Record<string, unknown> | null;
}

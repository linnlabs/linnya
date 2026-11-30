export type AppShutdownIntent = 'ordinary_exit' | 'install_update' | 'startup_failure';

export type UserPreparedAppShutdownIntent = Exclude<AppShutdownIntent, 'startup_failure'>;

export type AppShutdownPhase =
  | 'running'
  | 'preparing_exit'
  | 'shutdown_committed'
  | 'update_handoff'
  | 'exited';

export type AppShutdownPreparation = 'kept_open' | 'ready_to_quit';

export type AppShutdownRequestOutcome =
  | 'kept_open'
  | 'shutdown_committed'
  | 'update_not_ready'
  | 'intent_conflict';

export interface AppShutdownCompletion {
  readonly intent: AppShutdownIntent;
  readonly exitCode: 0 | 1 | null;
  readonly completed: boolean;
  readonly updateHandoffStarted: boolean;
}

/** restart：安装后重新打开；install_on_exit：普通退出时顺带安装，不重新打开。 */
export type UpdateHandoffMode = 'restart' | 'install_on_exit';

export interface UpdateHandoffPort {
  isReady(): boolean;
  handoff(mode: UpdateHandoffMode): void;
}

export interface AppShutdownLifecyclePorts {
  readonly prepareAppShutdown: (
    intent: UserPreparedAppShutdownIntent,
  ) => Promise<AppShutdownPreparation>;
  readonly commitWindowClosePermission: () => void;
  readonly requestElectronQuit: () => void;
  readonly runShutdownStages: (intent: AppShutdownIntent) => Promise<void>;
  readonly drainDiagnosticLog: () => Promise<void>;
  readonly exitElectron: (exitCode: 0 | 1) => void;
  readonly updateHandoff: UpdateHandoffPort;
}

export interface AppShutdownLifecycle {
  /** onCommitted 只在用户确认退出、退出已提交后调用；用户选择留下时不调用。 */
  requestOrdinaryExit(onCommitted?: () => void): Promise<AppShutdownRequestOutcome>;
  requestInstallUpdate(onCommitted?: () => void): Promise<AppShutdownRequestOutcome>;
  requestStartupFailure(): void;
  completeCommittedShutdown(): Promise<AppShutdownCompletion>;
  getPhase(): AppShutdownPhase;
  getIntent(): AppShutdownIntent | undefined;
  isWindowClosePermitted(): boolean;
  isUpdateHandoffInProgress(): boolean;
  canAcceptWindowRequest(): boolean;
}

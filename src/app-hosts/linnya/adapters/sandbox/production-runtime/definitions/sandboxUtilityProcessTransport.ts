import type {
  SandboxUtilityChildPayload,
  SandboxUtilityGeneration,
  SandboxUtilityHostPayload,
  SandboxUtilitySettlementFailure,
} from 'src/features/sandbox/runners/local-process/definitions/sandboxUtilityTransport';

export type SandboxUtilityStartPayload = Extract<
  SandboxUtilityHostPayload,
  { readonly kind: 'sandbox_start' }
>;

export type SandboxUtilityEvaluatorFramePayload = Extract<
  SandboxUtilityChildPayload,
  { readonly kind: 'sandbox_evaluator_frame' }
>;

export type SandboxUtilityTerminalPayload = Extract<
  SandboxUtilityChildPayload,
  { readonly kind: 'sandbox_terminal' }
>;

export interface SandboxUtilityProcessLike {
  readonly stderr: NodeJS.ReadableStream | null;
  postMessage(message: unknown): void;
  kill(): boolean;
  onMessage(listener: (message: unknown) => void): void;
  onceExit(listener: (exitCode: number, signal?: NodeJS.Signals | null) => void): void;
  onceError(listener: (error: Error) => void): void;
}

export interface SandboxUtilityProcessExit {
  readonly exitCode: number;
  readonly stderrBytes: number;
  readonly stderrTail: string;
  readonly transportFailure?: Error;
}

export interface SandboxUtilityProcessTerminal {
  readonly utilityPid: number;
  readonly evaluatorFrames: readonly SandboxUtilityEvaluatorFramePayload[];
  readonly terminal: SandboxUtilityTerminalPayload;
}

export interface SandboxUtilityProcessTransport {
  waitUntilReady(): Promise<number>;
  /** 仍可承接唯一一次 start：进程未退出、transport 未失败，且尚未发送 start 或 owner end。 */
  isStartable(): boolean;
  /** 只在能证明预热未交付运行身份时，才允许同一请求改走冷启动。 */
  canReplacePrewarm(): boolean;
  sendStart(payload: SandboxUtilityStartPayload): Promise<void>;
  sendCancel(runToken: string): Promise<void>;
  endOwner(): Promise<void>;
  waitForTerminal(): Promise<SandboxUtilityProcessTerminal>;
  waitForExit(): Promise<SandboxUtilityProcessExit>;
  killAndWait(): Promise<SandboxUtilityProcessExit>;
}

export interface SandboxPrewarmFailure {
  readonly reason: 'utility_fork_failed' | 'utility_exit' | 'evaluator_launch_failed' | 'evaluator_exit';
  readonly lifetimeMs: number;
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly settlementFailures?: readonly SandboxUtilitySettlementFailure[];
}

export interface CreateSandboxUtilityProcessTransportInput {
  readonly child: SandboxUtilityProcessLike;
  readonly generation: SandboxUtilityGeneration;
  readonly prewarm?: {
    readonly evaluator: boolean;
    onFailure(failure: SandboxPrewarmFailure): void;
    onUsed(): void;
  };
  readonly acknowledgementDeadlineMs?: number;
  readonly readyDeadlineMs?: number;
  readonly exitDeadlineMs?: number;
}

export type {
  SandboxRunnerBindingSpec,
  SandboxRunnerRequest,
  SandboxCapabilityCall,
  SandboxRunnerResult,
} from '@linnya/plugin-host-contract/backend/sandboxRuntime';

export interface SandboxRunnerExecutionOptions {
  readonly abortSignal?: AbortSignal;
}

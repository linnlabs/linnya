import type { ResourceLimits, SandboxJsonObject, SandboxJsonValue } from '@linnya/plugin-host-contract/backend/sandboxRuntime';

export type {
  SandboxJsonPrimitive,
  SandboxJsonValue,
  SandboxJsonObject,
  SandboxJsonArray,
  SandboxLanguage,
  SandboxExecutionMode,
  SandboxCapabilityName,
  SandboxErrorType,
  SandboxArtifactRef,
  ResourceLimits,
  SandboxCapabilityGrant,
  SandboxRequestTelemetry,
  SandboxExecutionRequest,
  SandboxError,
  SandboxUsage,
  SandboxRunnerDiagnostics,
  SandboxResultTelemetry,
  SandboxExecutionResult,
  SandboxPolicy,
  SandboxPreparedExecution,
  SandboxProfile,
} from '@linnya/plugin-host-contract/backend/sandboxRuntime';

export function isSandboxJsonValue(value: unknown): value is SandboxJsonValue {
  if (value === null) return true;
  if (typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) {
    return value.every((item) => isSandboxJsonValue(item));
  }
  if (!value || typeof value !== 'object') return false;
  return Object.values(value).every((entry) => isSandboxJsonValue(entry));
}

export function isSandboxJsonObject(value: unknown): value is SandboxJsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value) && isSandboxJsonValue(value);
}

export function mergeResourceLimits(
  base: Required<ResourceLimits>,
  override?: ResourceLimits,
): Required<ResourceLimits> {
  return {
    timeoutMs: override?.timeoutMs ?? base.timeoutMs,
    maxLogLines: override?.maxLogLines ?? base.maxLogLines,
    maxLogLineLength: override?.maxLogLineLength ?? base.maxLogLineLength,
    maxResultBytes: override?.maxResultBytes ?? base.maxResultBytes,
    maxSourceBytes: override?.maxSourceBytes ?? base.maxSourceBytes,
    maxCapabilityPayloadBytes: override?.maxCapabilityPayloadBytes ?? base.maxCapabilityPayloadBytes,
    maxHeapMb: override?.maxHeapMb ?? base.maxHeapMb,
    idleTimeoutMs: override?.idleTimeoutMs ?? base.idleTimeoutMs,
  };
}

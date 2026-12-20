import {
  SHELL_HARD_TIMEOUT_DEFAULT_SECONDS,
  SHELL_HARD_TIMEOUT_MAX_SECONDS,
} from '@app/schemas/commands';
import { resolveCommandActiveExecutionLimit } from 'src/domains/commands';
import type { CommandConstructionPolicy } from '../definitions/commandConstructionPolicy';

/**
 * Linnya 的产品施工策略：超时是固定事实，并行上限随本机内存变化。
 * 两个宿主只提供内存大小，不能各自另定上限；单次 route 或工具调用也不能覆盖。
 */
export function resolveLinnyaCommandConstructionPolicy(
  totalMemoryBytes: number,
): CommandConstructionPolicy {
  return Object.freeze({
    defaultHardTimeoutMs: SHELL_HARD_TIMEOUT_DEFAULT_SECONDS * 1_000,
    maximumHardTimeoutMs: SHELL_HARD_TIMEOUT_MAX_SECONDS * 1_000,
    maximumActiveExecutions: resolveCommandActiveExecutionLimit(totalMemoryBytes),
  });
}

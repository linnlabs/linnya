import {
  COMMAND_MAXIMUM_ACTIVE_EXECUTION_LIMIT,
  COMMAND_MINIMUM_ACTIVE_EXECUTION_LIMIT,
} from '../definitions/commandExecutionReservation';

const GIBIBYTE = 1_024 ** 3;
/** 沿用 8 GiB 机器 4 条的实测比例；每条命令的 runner 与 Shell 自身约占 150 MB，其余留给命令负载。 */
const GIBIBYTES_PER_ACTIVE_EXECUTION = 2;

/**
 * 同时运行的命令上限按物理内存定。四舍五入是因为系统会预留一部分内存，
 * 标称 16 GiB 的 Windows 通常只报告 15.8 GiB 左右，向下取整会少给一条。
 */
export function resolveCommandActiveExecutionLimit(totalMemoryBytes: number): number {
  const byMemory = Math.round(totalMemoryBytes / GIBIBYTE / GIBIBYTES_PER_ACTIVE_EXECUTION);
  return Math.min(
    COMMAND_MAXIMUM_ACTIVE_EXECUTION_LIMIT,
    Math.max(COMMAND_MINIMUM_ACTIVE_EXECUTION_LIMIT, byMemory),
  );
}

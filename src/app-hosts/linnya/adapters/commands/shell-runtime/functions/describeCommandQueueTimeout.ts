/**
 * 排队到期后交还给 Agent 的说明。必须讲清命令没有运行过、名额可能正被它自己留在后台的命令占着，
 * 否则模型容易当成命令失败去改写命令，或者立刻原样重试。
 */
export function describeCommandQueueTimeout(waitedMs: number): string {
  return [
    `No command slot became free within ${waitedMs / 1_000} seconds, so this command never started.`,
    'If you left commands running, wait for them or cancel them with the process tool before retrying.',
    'Otherwise the slots are held by other conversations: continue with other work and retry later.',
  ].join(' ');
}

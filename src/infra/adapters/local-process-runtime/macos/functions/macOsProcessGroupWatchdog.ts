import { sleep } from '@linnya/foundation';

import type {
  OwnedProcessRootExit,
  OwnedProcessTreeStopResult,
} from '../../../../../shared/process-runtime';
import {
  isMacOsProcessGroupAlive,
  listMacOsProcessGroupMembers,
  signalMacOsProcessGroupIfAlive,
  waitForMacOsProcessGroupEmpty,
} from './ownedMacOsProcessGroup';

const WATCHDOG_FORCE_DELAY_SECONDS = 0.4;
const WATCHDOG_FORCE_DELAY_MS = Math.round(WATCHDOG_FORCE_DELAY_SECONDS * 1_000);
const WATCHDOG_TREE_DEADLINE_MS = 1_500;
const DIRECT_KILL_TREE_DEADLINE_MS = 5_000;
const GRACE_ROOT_EXIT_WAIT_MS = 40;
const GRACE_POLL_INITIAL_MS = 15;
const GRACE_POLL_MAX_MS = 40;

/**
 * 两种 wrapper 只负责接好 fd 3（控制）和 fd 4（ready），不让用户命令继承。
 * 必须由 watchdog 自己在屏蔽信号后报告 PID，避免把父进程已 fork 当成就绪。
 */
export const MACOS_PROCESS_GROUP_WATCHDOG = `
  exec </dev/null >/dev/null 2>/dev/null
  trap '' TERM HUP
  zmodload zsh/system
  print -ru4 -- "R\${sysparams[pid]}"
  exec 4>&-
  while IFS= read -r owner_cmd <&3; do
    case "$owner_cmd" in
      R) exit 0 ;;
      T) kill -TERM -$$ ;;
      K) kill -KILL -$$; exit 0 ;;
    esac
  done
  kill -TERM -$$
  /bin/sleep ${WATCHDOG_FORCE_DELAY_SECONDS}
  kill -KILL -$$
`;

export function parseMacOsWatchdogReadyFrame(frame: string, processGroupId: number): number | null {
  const match = /^R([1-9][0-9]*)\n$/u.exec(frame);
  const pid = match ? Number(match[1]) : Number.NaN;
  return Number.isSafeInteger(pid) && pid !== processGroupId ? pid : null;
}

async function waitUntilEither(promise: Promise<unknown>, timeoutMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      promise.catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type GraceWatchdogWaitOutcome =
  | 'empty'
  | 'only_watchdog'
  | 'grace_expired'
  | 'listing_failed';

async function waitForOnlyWatchdogRemaining(input: {
  readonly processGroupId: number;
  readonly watchdogPid: number;
  readonly deadline: number;
  readonly rootExitPromise?: Promise<OwnedProcessRootExit>;
}): Promise<GraceWatchdogWaitOutcome> {
  const initialRemaining = input.deadline - Date.now();
  // 根进程已退出时直接探测，和 watchdog 处理 TERM 重叠，不给每条短命令增加固定延迟。
  if (input.rootExitPromise && initialRemaining > 0) {
    await waitUntilEither(input.rootExitPromise, Math.min(GRACE_ROOT_EXIT_WAIT_MS, initialRemaining));
  }

  let pollMs = GRACE_POLL_INITIAL_MS;
  while (true) {
    if (!isMacOsProcessGroupAlive(input.processGroupId)) {
      return 'empty';
    }
    const members = await listMacOsProcessGroupMembers(input.processGroupId);
    if (members === null) {
      return 'listing_failed';
    }
    // exec 期间 pgrep 可能漏报同组进程，空列表不能代替上面的内核树空确认。
    if (members.length === 1 && members[0] === input.watchdogPid) {
      return 'only_watchdog';
    }
    const remaining = input.deadline - Date.now();
    if (remaining <= 0) {
      return 'grace_expired';
    }
    await sleep(Math.min(pollMs, remaining));
    pollMs = Math.min(pollMs * 2, GRACE_POLL_MAX_MS);
  }
}

/** 启动回滚已关闭控制通道，和运行期共用最后的组空屏障。 */
export async function waitForMacOsWatchdogCleanup(
  processGroupId: number,
  releaseDeadline?: number,
): Promise<void> {
  // R 只解除 watchdog，不证明组已空。漏报的后代仍享有从 T 起算的剩余宽限期。
  const waitMs = releaseDeadline === undefined
    ? WATCHDOG_TREE_DEADLINE_MS
    : Math.max(0, releaseDeadline - Date.now());
  if (await waitForMacOsProcessGroupEmpty(processGroupId, waitMs)) return;
  signalMacOsProcessGroupIfAlive(processGroupId, 'SIGKILL');
  if (!await waitForMacOsProcessGroupEmpty(processGroupId, DIRECT_KILL_TREE_DEADLINE_MS)) {
    throw new Error(`macOS process group ${processGroupId} did not become empty`);
  }
}

export async function stopMacOsProcessGroup(input: {
  readonly processGroupId: number;
  readonly watchdogPid: number | undefined;
  readonly rootExitPromise?: Promise<OwnedProcessRootExit>;
  readonly writeCommand: (command: 'R\n' | 'T\n' | 'K\n') => boolean;
  readonly closeChannel: () => void | Promise<void>;
}): Promise<OwnedProcessTreeStopResult> {
  const { processGroupId, watchdogPid } = input;
  try {
    let releaseDeadline: number | undefined;
    try {
      if (!isMacOsProcessGroupAlive(processGroupId)) return { status: 'succeeded' };
      // 先向整组发 TERM。正在 exec 的后代可能从单次 pgrep 快照中消失，不能据此跳过 TERM。
      if (watchdogPid !== undefined && input.writeCommand('T\n')) {
        const deadline = Date.now() + WATCHDOG_FORCE_DELAY_MS;
        const outcome = await waitForOnlyWatchdogRemaining({
          processGroupId,
          watchdogPid,
          deadline,
          rootExitPromise: input.rootExitPromise,
        });
        if (outcome === 'empty') return { status: 'succeeded' };
        if (outcome === 'only_watchdog' && input.writeCommand('R\n')) releaseDeadline = deadline;
        if (outcome === 'grace_expired') input.writeCommand('K\n');
      }
    } finally {
      // 尚未就绪、查询失败或控制通道异常时，EOF 仍会触发 watchdog 自主回收。
      await input.closeChannel();
    }
    await waitForMacOsWatchdogCleanup(processGroupId, releaseDeadline);
    return { status: 'succeeded' };
  } catch (error) {
    return {
      status: 'failed',
      error: error instanceof Error ? error : new Error('macOS process tree cleanup failed'),
    };
  }
}

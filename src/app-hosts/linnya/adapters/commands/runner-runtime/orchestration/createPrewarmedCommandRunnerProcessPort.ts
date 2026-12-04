import type { CommandRunnerRequestV1 } from '@app/schemas/commands';

import type {
  CommandRunnerProcessControl,
  CommandRunnerProcessForkOptions,
  CommandRunnerProcessHandlers,
  CommandRunnerProcessPort,
} from '../../../../../../domains/commands';
import { isCommandRunnerReadyFrame } from '../../../../../../infra/adapters/command-runtime/runner';
import {
  DEFAULT_COMMAND_RUNNER_PREWARM_IDLE_TIMEOUT_MS,
  DEFAULT_COMMAND_RUNNER_PREWARM_MAX_IDLE_DIAGNOSTIC_BYTES,
  DEFAULT_COMMAND_RUNNER_PREWARM_RETIREMENT_CLOSE_DEADLINE_MS,
  DEFAULT_COMMAND_RUNNER_PREWARM_RETIREMENT_GRACE_MS,
  DEFAULT_COMMAND_RUNNER_PREWARM_STARTUP_TIMEOUT_MS,
  type CommandRunnerPrewarmMetricsSnapshot,
  type CommandRunnerPrewarmRefillTiming,
  type CommandRunnerPrewarmSlotState,
  type PrewarmedCommandRunnerOptions,
  type PrewarmedCommandRunnerProcessPort,
} from '../definitions/prewarmedCommandRunnerProcessPort';
import { createSingleSlotWarmCarrier } from '../shared/singleSlotWarmCarrier';

type SpareState = 'booting' | 'ready' | 'claimed' | 'dead';
type SpareRetirementReason =
  | 'startup_timeout'
  | 'idle_timeout'
  | 'unclaimed_death'
  | 'dispose';

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let resolvePromise: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return { promise, resolve: resolvePromise };
}

function requirePositiveSafeInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${label} must be a positive safe integer`);
  }
  return value;
}

interface SpareRunner {
  state: SpareState;
  control: CommandRunnerProcessControl | undefined;
  readyConsumed: boolean;
  closed: boolean;
  retired: boolean;
  startupTimer?: NodeJS.Timeout;
  idleDiagnosticBytes: number;
  readonly closedDeferred: Deferred<void>;
  /** 领取后绑定的中继接收端；未领取前保持 undefined，绝不泄漏任何预热期事件。 */
  claimedSink?: ClaimedSpareSink;
}

interface ClaimedSpareSink {
  onMessage(message: unknown): void;
  onDiagnostic(bytes: Uint8Array): void;
  onDisconnect(): void;
  onError(error: unknown): void;
  onClose(): void;
}

function isTerminalRunnerMessage(message: unknown): boolean {
  return typeof message === 'object'
    && message !== null
    && 'kind' in message
    && message.kind === 'command_runner_terminal';
}

/**
 * 一次性 Command Runner 的单槽空白预热装饰器。
 *
 * 设计要点：
 * - 零侵入 `disposableRunnerHostLifecycle`：外层仍按标准 `CommandRunnerProcessPort` 消费；
 * - 空白载体在 fork 时即挂载中继 handlers，仅在 claim 时切换至真实命令 handlers；
 * - 池子在内部消费单个 `command_runner_ready` 帧，绝不将其透传给 `acceptMessage`；
 * - 空闲期持续排空 stderr，既不写满管道，也不污染下一条命令的诊断流；
 * - 严格不可重发边界：仅在 `send(startRequest)` 被调用**之前**确认备用载体死亡时才允许回退冷 fork；
 *   一旦发起 `send`，无论发送失败还是随后断连，都必须让本次命令失败，绝不重发。
 */
export function createPrewarmedCommandRunnerProcessPort(
  inner: CommandRunnerProcessPort,
  options: PrewarmedCommandRunnerOptions = {},
): PrewarmedCommandRunnerProcessPort {
  const idleTimeoutMs = requirePositiveSafeInteger(
    options.idleTimeoutMs ?? DEFAULT_COMMAND_RUNNER_PREWARM_IDLE_TIMEOUT_MS,
    'command runner prewarm idle timeout',
  );
  const startupTimeoutMs = requirePositiveSafeInteger(
    options.startupTimeoutMs ?? DEFAULT_COMMAND_RUNNER_PREWARM_STARTUP_TIMEOUT_MS,
    'command runner prewarm startup timeout',
  );
  const retirementCloseDeadlineMs = requirePositiveSafeInteger(
    options.retirementCloseDeadlineMs ?? DEFAULT_COMMAND_RUNNER_PREWARM_RETIREMENT_CLOSE_DEADLINE_MS,
    'command runner prewarm retirement close deadline',
  );
  const retirementGraceMs = Math.min(
    requirePositiveSafeInteger(
      options.retirementGraceMs ?? DEFAULT_COMMAND_RUNNER_PREWARM_RETIREMENT_GRACE_MS,
      'command runner prewarm retirement grace',
    ),
    retirementCloseDeadlineMs,
  );
  const refillTiming: CommandRunnerPrewarmRefillTiming = options.refillTiming ?? 'on_claim';
  const onSpareDiagnostic = options.onSpareDiagnostic;

  const carrier = createSingleSlotWarmCarrier<SpareRunner>();
  let refillScheduled = false;
  let warmHits = 0;
  let bootingHits = 0;
  let misses = 0;
  let retiredStartupTimeout = 0;
  let retiredIdleTimeout = 0;
  let retiredUnclaimedDeath = 0;
  let retiredOnDispose = 0;
  let warmUpTriggers = 0;

  function clearStartupTimer(spare: SpareRunner): void {
    if (!spare.startupTimer) return;
    clearTimeout(spare.startupTimer);
    spare.startupTimer = undefined;
  }

  function recordUnusedRetirement(reason: SpareRetirementReason): void {
    switch (reason) {
      case 'startup_timeout':
        retiredStartupTimeout += 1;
        break;
      case 'idle_timeout':
        retiredIdleTimeout += 1;
        break;
      case 'unclaimed_death':
        retiredUnclaimedDeath += 1;
        break;
      case 'dispose':
        retiredOnDispose += 1;
        break;
    }
  }

  function terminateSpareAndWait(spare: SpareRunner): Promise<void> {
    if (spare.closed) return Promise.resolve();
    const control = spare.control;
    if (!control) return Promise.resolve();
    try {
      control.disconnect();
    } catch {
      try {
        control.kill();
      } catch {
        // 退役兜底吞掉同步异常，避免阻断后续清理。
      }
    }
    return new Promise<void>((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(graceTimer);
        clearTimeout(deadlineTimer);
        resolve();
      };
      const graceTimer = setTimeout(() => {
        if (spare.closed) {
          finish();
          return;
        }
        try {
          control.kill();
        } catch {
          // 忽略已退出进程的 kill 异常。
        }
      }, retirementGraceMs);
      graceTimer.unref();
      const deadlineTimer = setTimeout(finish, retirementCloseDeadlineMs);
      deadlineTimer.unref();
      void spare.closedDeferred.promise.then(finish);
    });
  }

  function retireSpare(spare: SpareRunner, reason: SpareRetirementReason): Promise<void> {
    clearStartupTimer(spare);
    carrier.evictIfCurrent(spare);
    if (spare.state !== 'claimed') {
      spare.state = 'dead';
    }
    if (!spare.retired) {
      spare.retired = true;
      recordUnusedRetirement(reason);
    }
    const work = terminateSpareAndWait(spare);
    carrier.trackRetirement(work);
    return work;
  }

  function handleIdleDiagnostic(spare: SpareRunner, bytes: Uint8Array): void {
    // 持续排空空闲载体的 stderr 管道，防止写满缓冲区；可选旁路回调仅在限额内观察，
    // 且绝不缓存留给后续真实命令。
    if (bytes.byteLength === 0) return;
    const remaining = DEFAULT_COMMAND_RUNNER_PREWARM_MAX_IDLE_DIAGNOSTIC_BYTES
      - spare.idleDiagnosticBytes;
    if (remaining <= 0) return;
    const bounded = bytes.byteLength <= remaining ? bytes : bytes.subarray(0, remaining);
    spare.idleDiagnosticBytes += bounded.byteLength;
    if (!onSpareDiagnostic) return;
    try {
      onSpareDiagnostic(bounded);
    } catch {
      // 预热诊断是旁路观察，失败不得影响预热池或主路径。
    }
  }

  function spawnSpare(): boolean {
    if (carrier.isDisposed() || carrier.peek() !== undefined) return false;

    const spare: SpareRunner = {
      state: 'booting',
      control: undefined,
      readyConsumed: false,
      closed: false,
      retired: false,
      idleDiagnosticBytes: 0,
      closedDeferred: deferred<void>(),
    };

    const relayHandlers: CommandRunnerProcessHandlers = {
      onMessage(message: unknown) {
        if (spare.state === 'claimed') {
          if (!spare.readyConsumed && isCommandRunnerReadyFrame(message)) {
            spare.readyConsumed = true;
            return;
          }
          // 收到首条真实 runner 事件后关闭 ready 消费窗口，防止迟到 ready 帧被静默吞掉。
          spare.readyConsumed = true;
          spare.claimedSink?.onMessage(message);
          return;
        }
        if (spare.state === 'dead') return;
        if (spare.state === 'booting' && !spare.readyConsumed && isCommandRunnerReadyFrame(message)) {
          spare.readyConsumed = true;
          spare.state = 'ready';
          clearStartupTimer(spare);
          carrier.armIdleTimer(spare, idleTimeoutMs, expired => {
            void retireSpare(expired, 'idle_timeout');
          });
          return;
        }
        // 未领取期间收到任何意外消息（包括重复 ready 帧）都视为载体异常，立即退役。
        void retireSpare(spare, 'unclaimed_death');
      },
      onDiagnostic(bytes: Uint8Array) {
        if (spare.state === 'claimed') {
          spare.claimedSink?.onDiagnostic(bytes);
          return;
        }
        handleIdleDiagnostic(spare, bytes);
      },
      onDisconnect() {
        if (spare.state === 'claimed') {
          spare.claimedSink?.onDisconnect();
          return;
        }
        if (spare.state === 'dead') return;
        void retireSpare(spare, 'unclaimed_death');
      },
      onError(error: unknown) {
        if (spare.state === 'claimed') {
          spare.claimedSink?.onError(error);
          return;
        }
        if (spare.state === 'dead') return;
        void retireSpare(spare, 'unclaimed_death');
      },
      onClose() {
        if (spare.closed) return;
        spare.closed = true;
        clearStartupTimer(spare);
        spare.closedDeferred.resolve();
        if (spare.state === 'claimed') {
          spare.claimedSink?.onClose();
          return;
        }
        if (spare.state === 'dead') {
          carrier.evictIfCurrent(spare);
          return;
        }
        void retireSpare(spare, 'unclaimed_death');
      },
    };

    let control: CommandRunnerProcessControl;
    try {
      control = inner.fork(relayHandlers, { emitReady: true });
    } catch {
      // 预热只是延迟优化；fork 失败留给真实命令的现场冷启动按正式错误暴露。
      return false;
    }

    spare.control = control;
    // inner.fork() 可能在同步返回前就已触发 onError/onClose/onMessage(ready)。
    if (spare.state === 'dead' || spare.closed) {
      void retireSpare(spare, 'unclaimed_death');
      return false;
    }
    if (!carrier.put(spare)) {
      void retireSpare(spare, carrier.isDisposed() ? 'dispose' : 'unclaimed_death');
      return false;
    }
    if (spare.state === 'ready') {
      carrier.armIdleTimer(spare, idleTimeoutMs, expired => {
        void retireSpare(expired, 'idle_timeout');
      });
    } else {
      spare.startupTimer = setTimeout(() => {
        if (spare.state === 'booting') {
          void retireSpare(spare, 'startup_timeout');
        }
      }, startupTimeoutMs);
      spare.startupTimer.unref();
    }
    return true;
  }

  function scheduleRefill(): void {
    if (carrier.isDisposed() || refillScheduled || carrier.peek() !== undefined) return;
    refillScheduled = true;
    // 在当前命令完成同步 send(startRequest) 之后再异步补位，避免子进程 fork 争抢首帧发送。
    queueMicrotask(() => {
      refillScheduled = false;
      if (carrier.isDisposed()) return;
      spawnSpare();
    });
  }

  function decorateHandlersForDeferredRefill(
    handlers: CommandRunnerProcessHandlers,
  ): CommandRunnerProcessHandlers {
    if (refillTiming === 'on_claim') return handlers;
    let triggered = false;
    const triggerOnce = (): void => {
      if (triggered) return;
      triggered = true;
      scheduleRefill();
    };
    return {
      onMessage(message: unknown) {
        if (refillTiming === 'on_first_frame' || isTerminalRunnerMessage(message)) {
          triggerOnce();
        }
        handlers.onMessage(message);
      },
      onDiagnostic: handlers.onDiagnostic,
      onDisconnect: handlers.onDisconnect,
      onError: handlers.onError,
      onClose() {
        triggerOnce();
        handlers.onClose();
      },
    };
  }

  function claimSpare(
    spare: SpareRunner,
    spareControl: CommandRunnerProcessControl,
    claimedState: 'ready' | 'booting',
    realHandlers: CommandRunnerProcessHandlers,
  ): CommandRunnerProcessControl {
    clearStartupTimer(spare);
    const effectiveHandlers = decorateHandlersForDeferredRefill(realHandlers);
    spare.state = 'claimed';
    if (claimedState === 'ready') warmHits += 1;
    else bootingHits += 1;

    let activeControl: CommandRunnerProcessControl = spareControl;
    let sendInvoked = false;
    let deadBeforeSend = false;
    let closeForwarded = false;
    let detachedFromSpare = false;

    function forwardCloseOnce(): void {
      if (closeForwarded) return;
      closeForwarded = true;
      effectiveHandlers.onClose();
    }

    function markSpareDeadBeforeSend(): void {
      if (deadBeforeSend) return;
      deadBeforeSend = true;
      if (!spare.retired) {
        spare.retired = true;
        recordUnusedRetirement('unclaimed_death');
      }
      if (claimedState === 'ready') warmHits -= 1;
      else bootingHits -= 1;
      carrier.trackRetirement(terminateSpareAndWait(spare));
    }

    spare.claimedSink = {
      onMessage(message: unknown) {
        if (detachedFromSpare) return;
        if (!sendInvoked) {
          // send(startRequest) 前不可能有合法命令事件；视为备用载体损坏并在 send 前回退冷启。
          markSpareDeadBeforeSend();
          return;
        }
        effectiveHandlers.onMessage(message);
      },
      onDiagnostic(bytes: Uint8Array) {
        if (detachedFromSpare) return;
        if (!sendInvoked) {
          handleIdleDiagnostic(spare, bytes);
          return;
        }
        effectiveHandlers.onDiagnostic(bytes);
      },
      onDisconnect() {
        if (detachedFromSpare) return;
        if (!sendInvoked) {
          markSpareDeadBeforeSend();
          return;
        }
        effectiveHandlers.onDisconnect();
      },
      onError(error: unknown) {
        if (detachedFromSpare) return;
        if (!sendInvoked) {
          markSpareDeadBeforeSend();
          return;
        }
        effectiveHandlers.onError(error);
      },
      onClose() {
        if (detachedFromSpare) return;
        if (!sendInvoked) {
          markSpareDeadBeforeSend();
          return;
        }
        forwardCloseOnce();
      },
    };

    if (refillTiming === 'on_claim') {
      scheduleRefill();
    }

    return Object.freeze({
      send(request: CommandRunnerRequestV1): Promise<void> {
        if (!sendInvoked) {
          // 严格不可重发边界：仅在调用 send 之前已确认备用载体死亡时允许回退一次现场冷 fork；
          // 一旦 sendInvoked 置为 true，此后任意发送报错或载体死亡都绝不重发。
          if (deadBeforeSend) {
            detachedFromSpare = true;
            misses += 1;
            try {
              activeControl = inner.fork(effectiveHandlers);
            } catch (error: unknown) {
              sendInvoked = true;
              forwardCloseOnce();
              return Promise.reject(error);
            }
          }
          sendInvoked = true;
        }
        return activeControl.send(request);
      },
      disconnect() {
        if (!sendInvoked && deadBeforeSend) {
          detachedFromSpare = true;
          forwardCloseOnce();
          return;
        }
        activeControl.disconnect();
      },
      kill() {
        if (!sendInvoked && deadBeforeSend) {
          detachedFromSpare = true;
          forwardCloseOnce();
          return;
        }
        activeControl.kill();
      },
    });
  }

  function currentSlotState(): CommandRunnerPrewarmSlotState {
    if (carrier.isDisposed()) return 'disposed';
    const current = carrier.peek();
    if (!current) return 'empty';
    if (current.state === 'ready') return 'ready';
    if (current.state === 'booting') return 'booting';
    return 'empty';
  }

  return Object.freeze({
    fork(
      handlers: CommandRunnerProcessHandlers,
      forkOptions?: CommandRunnerProcessForkOptions,
    ): CommandRunnerProcessControl {
      // 若调用方显式要求透传原始 ready 握手（如嵌套调试），绕过池子直连内层。
      if (forkOptions?.emitReady) {
        return inner.fork(handlers, forkOptions);
      }
      const spare = carrier.take();
      if (
        spare
        && spare.control
        && !spare.closed
        && (spare.state === 'ready' || spare.state === 'booting')
      ) {
        return claimSpare(spare, spare.control, spare.state, handlers);
      }
      if (spare) {
        void retireSpare(spare, 'unclaimed_death');
      }
      misses += 1;
      const effectiveHandlers = decorateHandlersForDeferredRefill(handlers);
      const control = inner.fork(effectiveHandlers);
      if (refillTiming === 'on_claim') {
        scheduleRefill();
      }
      return control;
    },

    warmUp(): void {
      if (carrier.isDisposed() || carrier.peek() !== undefined) return;
      if (spawnSpare()) {
        warmUpTriggers += 1;
      }
    },

    readMetrics(): CommandRunnerPrewarmMetricsSnapshot {
      const retiredUnused = retiredStartupTimeout
        + retiredIdleTimeout
        + retiredUnclaimedDeath
        + retiredOnDispose;
      return Object.freeze({
        warmHits,
        bootingHits,
        misses,
        retiredUnused,
        retiredStartupTimeout,
        retiredIdleTimeout,
        retiredUnclaimedDeath,
        retiredOnDispose,
        warmUpTriggers,
        slotState: currentSlotState(),
      });
    },

    dispose(): Promise<void> {
      refillScheduled = false;
      return carrier.dispose(spare => retireSpare(spare, 'dispose'));
    },
  });
}

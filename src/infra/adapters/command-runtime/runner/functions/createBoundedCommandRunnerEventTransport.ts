import {
  COMMAND_RUNTIME_PROTOCOL_VERSION,
  MAX_COMMAND_OUTPUT_EVENT_BYTES,
  parseCommandRunnerEvent,
  type CommandRunnerEventV1,
} from '@app/schemas/commands';

import type {
  CommandRunnerEventSendOperation,
  CommandRunnerEventTransport,
  CommandRunnerOutputEventV1,
  CommandRunnerOutputTransportLimits,
} from '../definitions/commandRunnerOutputTransport';
import { DEFAULT_COMMAND_RUNNER_OUTPUT_TRANSPORT_LIMITS } from '../definitions/commandRunnerOutputTransport';

interface PendingOutputEvent {
  readonly event: CommandRunnerOutputEventV1;
  readonly byteLength: number;
}

function isCommandRunnerOutputEvent(
  event: CommandRunnerEventV1,
): event is CommandRunnerOutputEventV1 {
  return event.kind === 'command_runner_output'
    || event.kind === 'command_runner_pty_output';
}

function assertValidOutputEvent(event: CommandRunnerOutputEventV1): void {
  if (
    event.protocol_version !== COMMAND_RUNTIME_PROTOCOL_VERSION
    || !isCommandRunnerOutputEvent(event)
  ) {
    throw new Error('command runner output transport only accepts output events');
  }
  const validChannel = event.kind === 'command_runner_output'
    ? (event.channel === 'stdout' || event.channel === 'stderr')
    : event.channel === 'terminal';
  if (!validChannel) {
    throw new Error('command runner output event channel does not match event kind');
  }
  if (!Number.isSafeInteger(event.sequence) || event.sequence < 0) {
    throw new Error('command runner output event sequence must be a non-negative safe integer');
  }
  if (
    !(event.bytes instanceof Uint8Array)
    || event.bytes.byteLength === 0
    || event.bytes.byteLength > MAX_COMMAND_OUTPUT_EVENT_BYTES
  ) {
    throw new Error(
      `command output must be a non-empty Uint8Array no larger than ${MAX_COMMAND_OUTPUT_EVENT_BYTES} bytes`,
    );
  }
}

function validateLimits(
  limits: CommandRunnerOutputTransportLimits,
): CommandRunnerOutputTransportLimits {
  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`command runner output transport ${name} must be a positive safe integer`);
    }
  }
  return Object.freeze({
    maxPendingEvents: limits.maxPendingEvents,
    maxPendingBytes: limits.maxPendingBytes,
  });
}

/**
 * 每次只把一个 event 交给 Node IPC；callback 返回前仍计入预算。这样 process.send
 * 内部不会先堆出一条不可观察的无界队列，runner 也能在 host 变慢时继续读取系统 pipe。
 */
export function createBoundedCommandRunnerEventTransport(input: {
  readonly send: CommandRunnerEventSendOperation;
  readonly limits?: CommandRunnerOutputTransportLimits;
}): CommandRunnerEventTransport {
  const limits = validateLimits(
    input.limits ?? DEFAULT_COMMAND_RUNNER_OUTPUT_TRANSPORT_LIMITS,
  );
  const queue: Array<PendingOutputEvent | undefined> = [];
  let queueHead = 0;
  let pendingEvents = 0;
  let pendingBytes = 0;
  let pumpPromise: Promise<void> | undefined;
  let controlTail: Promise<void> = Promise.resolve();
  let firstFailure: unknown;

  function fits(byteLength: number): boolean {
    return pendingEvents < limits.maxPendingEvents
      && byteLength <= limits.maxPendingBytes - pendingBytes;
  }

  function compactQueueIfNeeded(): void {
    if (queueHead === queue.length) {
      queue.length = 0;
      queueHead = 0;
    } else if (queueHead >= 64 && queueHead * 2 >= queue.length) {
      queue.copyWithin(0, queueHead);
      queue.length -= queueHead;
      queueHead = 0;
    }
  }

  function stopAfterFailure(error: unknown): void {
    firstFailure ??= error;
    for (let index = queueHead; index < queue.length; index += 1) {
      const pending = queue[index];
      if (!pending) continue;
      pendingEvents -= 1;
      pendingBytes -= pending.byteLength;
    }
    queue.length = 0;
    queueHead = 0;
  }

  async function pump(): Promise<void> {
    while (queueHead < queue.length && firstFailure === undefined) {
      const pending = queue[queueHead];
      queue[queueHead] = undefined;
      queueHead += 1;
      compactQueueIfNeeded();
      if (!pending) break;
      try {
        await input.send(pending.event);
      } catch (error) {
        stopAfterFailure(error);
      } finally {
        pendingEvents -= 1;
        pendingBytes -= pending.byteLength;
      }
    }
  }

  function schedulePump(): void {
    if (pumpPromise || firstFailure !== undefined || queueHead >= queue.length) return;
    pumpPromise = Promise.resolve()
      .then(() => pump())
      .finally(() => {
        pumpPromise = undefined;
        if (queueHead < queue.length && firstFailure === undefined) schedulePump();
      });
  }

  async function flush(): Promise<void> {
    schedulePump();
    await pumpPromise;
    if (firstFailure !== undefined) throw firstFailure;
  }

  return {
    offerOutput(rawEvent, options) {
      if (firstFailure !== undefined) return { status: 'unavailable' };
      assertValidOutputEvent(rawEvent);
      if (!fits(rawEvent.bytes.byteLength)) return { status: 'overloaded' };

      // advanced IPC 仍是异步发送；必须切断 Node Buffer 复用和大 backing buffer view。
      // 同一可信域内只做一次独占拷贝，不再对同一事件重复执行 Zod 解析。
      const reuseOwnedBytes = options?.bytesOwned === true
        && rawEvent.bytes.byteOffset === 0
        && rawEvent.bytes.byteLength === rawEvent.bytes.buffer.byteLength;
      const event: CommandRunnerOutputEventV1 = reuseOwnedBytes
        ? rawEvent
        : rawEvent.kind === 'command_runner_output'
          ? { ...rawEvent, bytes: rawEvent.bytes.slice() }
          : { ...rawEvent, bytes: rawEvent.bytes.slice() };
      queue.push({ event, byteLength: event.bytes.byteLength });
      pendingEvents += 1;
      pendingBytes += event.bytes.byteLength;
      schedulePump();
      return { status: 'accepted' };
    },

    sendControl(rawEvent) {
      const event = parseCommandRunnerEvent(rawEvent);
      if (isCommandRunnerOutputEvent(event)) {
        throw new Error('command runner control transport cannot send output events');
      }
      // started、交互结果和 terminal 都共享这条顺序链。只分别 flush output 会让两个
      // 并发 control 同时进入底层 IPC，terminal 可能越过已经产生的交互结果。
      const operation = controlTail.then(async () => {
        await flush();
        try {
          await input.send(event);
        } catch (error) {
          firstFailure ??= error;
          throw error;
        }
      });
      controlTail = operation.then(() => undefined, () => undefined);
      return operation;
    },
  };
}

import { randomUUID } from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CommandExecutionIdentitySchema,
  CommandOwnerGenerationIdSchema,
  CommandProcessHandleSchema,
  PipeCommandLaunchSnapshotV1Schema,
  parseCommandExecutionTerminal,
  parseCommandRunnerEvent,
  parseCommandRunnerRequest,
  type CommandExecutionIdentity,
  type CommandOwnerGenerationId,
  type CommandRunnerRequestV1,
  type PipeCommandLaunchSnapshotV1,
} from '@app/schemas/commands';
import {
  CommandArtifactInstanceIdSchema,
  COMMAND_MINIMUM_ACTIVE_EXECUTION_LIMIT,
  type CommandOutputArtifactOwner,
  type CommandRunnerProcessControl,
  type CommandRunnerProcessForkOptions,
  type CommandRunnerProcessHandlers,
  type CommandRunnerProcessPort,
} from '../../../../../../domains/commands';
import { createFileCommandOutputArtifactPort } from '../../../../../../infra/adapters/command-runtime/output';
import { COMMAND_RUNNER_READY_FRAME } from '../../../../../../infra/adapters/command-runtime/runner';
import type { ToolOutputTextBlobWriter } from '../../../../../../tools/tool_output';
import { createLocalCommandExecutionOwner } from '../../process-owner';
import { createDisposablePipeCommandPreparedRuntime } from '../orchestration/createDisposablePipeCommandPreparedRuntime';
import { createPrewarmedCommandRunnerProcessPort } from '../orchestration/createPrewarmedCommandRunnerProcessPort';

interface FakeRunnerInstance {
  readonly id: number;
  readonly forkOptions?: CommandRunnerProcessForkOptions;
  readonly handlers: CommandRunnerProcessHandlers;
  readonly sent: CommandRunnerRequestV1[];
  readonly firstSend: Promise<CommandRunnerRequestV1>;
  disconnectCalls: number;
  killCalls: number;
  sendBehavior?: (request: CommandRunnerRequestV1) => Promise<void>;
  autoCloseOnDisconnect: boolean;
  autoCloseOnKill: boolean;
  emitReady(): void;
  emitMessage(message: unknown): void;
  emitDiagnostic(text: string): void;
  emitDisconnect(): void;
  emitError(error: unknown): void;
  emitClose(): void;
}

const tempRoots: string[] = [];

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(tempRoots.splice(0).map(root => (
    fsp.rm(root, { recursive: true, force: true })
  )));
});

async function createTempRoot(): Promise<string> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-prewarm-test-'));
  tempRoots.push(root);
  return root;
}

function requireInstance(instances: readonly FakeRunnerInstance[], index: number): FakeRunnerInstance {
  const instance = instances[index];
  if (!instance) throw new Error(`expected fake runner instance at index ${index}`);
  return instance;
}

function createFakeInnerPort(options: {
  readonly autoCloseOnDisconnect?: boolean;
  readonly autoCloseOnKill?: boolean;
} = {}): {
  readonly port: CommandRunnerProcessPort;
  readonly instances: FakeRunnerInstance[];
  throwOnNextFork: Error | undefined;
} {
  const instances: FakeRunnerInstance[] = [];
  const state = { throwOnNextFork: undefined as Error | undefined };

  const port: CommandRunnerProcessPort = {
    fork(
      handlers: CommandRunnerProcessHandlers,
      forkOptions?: CommandRunnerProcessForkOptions,
    ): CommandRunnerProcessControl {
      if (state.throwOnNextFork) {
        const error = state.throwOnNextFork;
        state.throwOnNextFork = undefined;
        throw error;
      }
      let closed = false;
      let resolveFirstSend: (request: CommandRunnerRequestV1) => void = () => {};
      const firstSend = new Promise<CommandRunnerRequestV1>((resolve) => {
        resolveFirstSend = resolve;
      });
      const instance: FakeRunnerInstance = {
        id: instances.length + 1,
        forkOptions,
        handlers,
        sent: [],
        firstSend,
        disconnectCalls: 0,
        killCalls: 0,
        autoCloseOnDisconnect: options.autoCloseOnDisconnect ?? true,
        autoCloseOnKill: options.autoCloseOnKill ?? true,
        emitReady() {
          handlers.onMessage(COMMAND_RUNNER_READY_FRAME);
        },
        emitMessage(message: unknown) {
          handlers.onMessage(message);
        },
        emitDiagnostic(text: string) {
          handlers.onDiagnostic(Buffer.from(text, 'utf8'));
        },
        emitDisconnect() {
          handlers.onDisconnect();
        },
        emitError(error: unknown) {
          handlers.onError(error);
        },
        emitClose() {
          if (closed) return;
          closed = true;
          handlers.onClose();
        },
      };
      instances.push(instance);
      return {
        send(request: CommandRunnerRequestV1) {
          instance.sent.push(request);
          if (instance.sent.length === 1) resolveFirstSend(request);
          if (instance.sendBehavior) return instance.sendBehavior(request);
          return Promise.resolve();
        },
        disconnect() {
          instance.disconnectCalls += 1;
          if (instance.autoCloseOnDisconnect) {
            queueMicrotask(() => instance.emitClose());
          }
        },
        kill() {
          instance.killCalls += 1;
          if (instance.autoCloseOnKill) {
            queueMicrotask(() => instance.emitClose());
          }
        },
      };
    },
  };

  return Object.defineProperty(
    { port, instances, throwOnNextFork: undefined as Error | undefined },
    'throwOnNextFork',
    {
      get: () => state.throwOnNextFork,
      set: (value: Error | undefined) => { state.throwOnNextFork = value; },
    },
  );
}

function createIdentity(
  ownerGenerationId?: CommandOwnerGenerationId,
): CommandExecutionIdentity {
  return CommandExecutionIdentitySchema.parse({
    conversation_id: `prewarm-conversation-${randomUUID()}`,
    agent_run_id: `prewarm-run-${randomUUID()}`,
    origin_tool_call_id: `prewarm-call-${randomUUID()}`,
    command_execution_id: `command_execution_${randomUUID()}`,
    owner_generation_id: ownerGenerationId ?? `command_owner_${randomUUID()}`,
    created_at_ms: 100,
  });
}

function createPipeLaunch(identity: CommandExecutionIdentity, command = 'echo hi'): PipeCommandLaunchSnapshotV1 {
  const permission = {
    protocol_version: 1 as const,
    kind: 'command_permission_snapshot' as const,
    identity,
    base_level: 'standard' as const,
    effective_level: 'standard' as const,
    grant_source: 'global_setting' as const,
    internal_data_access: 'denied' as const,
  };
  return PipeCommandLaunchSnapshotV1Schema.parse({
    protocol_version: 1,
    kind: 'pipe_command_launch_snapshot',
    mode: 'pipe',
    stdin: 'closed',
    conversation_root: '/workspace/conversation',
    proposal: {
      protocol_version: 1,
      kind: 'shell_command_proposal',
      identity,
      command,
      cwd: '/workspace/conversation',
      permission,
    },
    permission,
    shell: {
      platform: 'macos',
      shell_semantics_id: 'zsh',
      shell_version: '5.9',
      snapshot_revision: 'rev-1',
      output_text_encoding: 'utf-8',
      command_invocation_profile_id: 'plain-v1',
      executable_path: '/bin/zsh',
      argv_prefix: ['-f', '-c'],
    },
    environment: {
      revision: 'rev-1',
      entries: { PATH: '/usr/bin:/bin' },
    },
    lifecycle_policy: 'terminate_with_run',
    hard_timeout_ms: 30_000,
  });
}

function createStartRequest(identity: CommandExecutionIdentity, command = 'echo hi'): CommandRunnerRequestV1 {
  return parseCommandRunnerRequest({
    protocol_version: 1,
    kind: 'command_runner_start',
    launch: createPipeLaunch(identity, command),
  });
}

function createMemoryTextWriter(): ToolOutputTextBlobWriter {
  return {
    async append() {},
    async finalize() {
      return {
        blobId: randomUUID().replace(/-/gu, '').slice(0, 16),
        filePath: `/virtual/${randomUUID()}/manifest.json`,
        stagingCleanup: 'complete',
      };
    },
    async finalizeCommittedPrefix() {
      return { status: 'not_created', reason: 'no_committed_block' };
    },
    async abort() {},
  };
}

function createArtifactOwner(identity: CommandExecutionIdentity): CommandOutputArtifactOwner {
  return {
    identity,
    instance_id: CommandArtifactInstanceIdSchema.parse(`instance-${randomUUID()}`),
  };
}

function emitNaturalPipeCompletion(
  runner: FakeRunnerInstance,
  identity: CommandExecutionIdentity,
  stdoutText: string,
): void {
  const bytes = Buffer.from(stdoutText, 'utf8');
  runner.emitMessage(parseCommandRunnerEvent({
    protocol_version: 1,
    kind: 'command_runner_started',
    identity,
    started_at_ms: 120,
  }));
  runner.emitMessage(parseCommandRunnerEvent({
    protocol_version: 1,
    kind: 'command_runner_output',
    identity,
    channel: 'stdout',
    sequence: 0,
    bytes,
  }));
  runner.emitMessage(parseCommandRunnerEvent({
    protocol_version: 1,
    kind: 'command_runner_terminal',
    terminal: parseCommandExecutionTerminal({
      protocol_version: 1,
      kind: 'command_execution_terminal',
      identity,
      settled_at_ms: 140,
      outcome: 'execution_ended',
      termination_cause: 'natural_exit',
      process_exit: { status: 'observed', exit_code: 0, signal: null },
      output_drain: { status: 'complete' },
      tree_cleanup: { status: 'succeeded' },
      resource_release: { status: 'succeeded' },
    }),
    output_sources: {
      mode: 'pipe',
      stdout: {
        source_completion: 'complete',
        next_sequence: 1,
        observed_bytes: bytes.byteLength,
      },
      stderr: {
        source_completion: 'complete',
        next_sequence: 0,
        observed_bytes: 0,
      },
    },
  }));
  runner.emitClose();
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('createPrewarmedCommandRunnerProcessPort', () => {
  it('hits a ready spare, consumes internal ready frame, and asynchronously refills 1 spare on claim', async () => {
    const root = await createTempRoot();
    const inner = createFakeInnerPort();
    const prewarmed = createPrewarmedCommandRunnerProcessPort(inner.port);

    prewarmed.warmUp();
    // 幂等：已有 booting 槽位时不重复 fork。
    prewarmed.warmUp();
    expect(inner.instances).toHaveLength(1);
    const spare = requireInstance(inner.instances, 0);
    expect(spare.forkOptions).toEqual({ emitReady: true });
    expect(prewarmed.readMetrics()).toMatchObject({
      warmUpTriggers: 1,
      slotState: 'booting',
    });

    spare.emitReady();
    expect(prewarmed.readMetrics()).toMatchObject({
      slotState: 'ready',
    });

    const identity = createIdentity();
    const runtime = createDisposablePipeCommandPreparedRuntime({
      launch: createPipeLaunch(identity),
      artifactOwner: createArtifactOwner(identity),
      artifactPort: createFileCommandOutputArtifactPort({ storageRoot: root }),
      runnerProcess: prewarmed,
      text: {
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 1_000 },
        agentTextProjectionLimits: { maxCharactersPerStream: 2_000, maxLinesPerStream: 200 },
        openWriter: async () => createMemoryTextWriter(),
      },
    });

    const startPromise = runtime.start();
    await spare.firstSend;
    await flushMicrotasks();

    expect(inner.instances).toHaveLength(2);
    expect(spare.sent).toHaveLength(1);
    const refilled = requireInstance(inner.instances, 1);
    expect(refilled.forkOptions).toEqual({ emitReady: true });
    expect(refilled.sent).toHaveLength(0);

    emitNaturalPipeCompletion(spare, identity, 'warm-hit\n');
    const started = await startPromise;
    const terminal = await runtime.terminal;
    expect(started.status).toBe('running');
    expect(terminal).toMatchObject({
      outcome: 'execution_ended',
      termination_cause: 'natural_exit',
    });
    expect(prewarmed.readMetrics()).toMatchObject({
      warmHits: 1,
      bootingHits: 0,
      misses: 0,
      retiredUnused: 0,
      slotState: 'booting',
    });

    await prewarmed.dispose();
  });

  it('hits a booting spare and consumes its delayed ready frame without triggering failProtocol', async () => {
    const root = await createTempRoot();
    const inner = createFakeInnerPort();
    const prewarmed = createPrewarmedCommandRunnerProcessPort(inner.port);

    prewarmed.warmUp();
    const spare = requireInstance(inner.instances, 0);
    expect(prewarmed.readMetrics().slotState).toBe('booting');

    const identity = createIdentity();
    const runtime = createDisposablePipeCommandPreparedRuntime({
      launch: createPipeLaunch(identity),
      artifactOwner: createArtifactOwner(identity),
      artifactPort: createFileCommandOutputArtifactPort({ storageRoot: root }),
      runnerProcess: prewarmed,
      text: {
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 1_000 },
        agentTextProjectionLimits: { maxCharactersPerStream: 2_000, maxLinesPerStream: 200 },
        openWriter: async () => createMemoryTextWriter(),
      },
    });

    const startPromise = runtime.start();
    await spare.firstSend;
    // 领取后才到达的单个 ready 帧由装饰器消费，绝不透传给 disposableRunnerHostLifecycle.acceptMessage。
    spare.emitReady();
    emitNaturalPipeCompletion(spare, identity, 'booting-hit\n');

    const started = await startPromise;
    const terminal = await runtime.terminal;
    expect(started.status).toBe('running');
    expect(terminal).toMatchObject({
      outcome: 'execution_ended',
      termination_cause: 'natural_exit',
    });
    expect(prewarmed.readMetrics()).toMatchObject({
      warmHits: 0,
      bootingHits: 1,
      misses: 0,
    });

    await prewarmed.dispose();
  });

  it('rejects a duplicate ready frame after claim as a protocol failure instead of silently swallowing it', async () => {
    const root = await createTempRoot();
    const inner = createFakeInnerPort();
    const prewarmed = createPrewarmedCommandRunnerProcessPort(inner.port);

    prewarmed.warmUp();
    const spare = requireInstance(inner.instances, 0);
    spare.emitReady();

    const identity = createIdentity();
    const runtime = createDisposablePipeCommandPreparedRuntime({
      launch: createPipeLaunch(identity),
      artifactOwner: createArtifactOwner(identity),
      artifactPort: createFileCommandOutputArtifactPort({ storageRoot: root }),
      runnerProcess: prewarmed,
      text: {
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 1_000 },
        agentTextProjectionLimits: { maxCharactersPerStream: 2_000, maxLinesPerStream: 200 },
        openWriter: async () => createMemoryTextWriter(),
      },
    });

    const startPromise = runtime.start();
    await spare.firstSend;
    // 已就绪载体在领取后再次发出 ready 帧属于协议违规，必须透传触发 failProtocol。
    spare.emitReady();
    const started = await startPromise;
    expect(started.status).toBe('terminal');
    expect((await runtime.terminal).outcome).toBe('runtime_failure');

    await prewarmed.dispose();
  });

  it('falls back to a cold fork on empty pool miss without --emit-ready and refills 1 spare', async () => {
    const inner = createFakeInnerPort();
    const prewarmed = createPrewarmedCommandRunnerProcessPort(inner.port);
    const messages: unknown[] = [];

    const control = prewarmed.fork({
      onMessage: message => messages.push(message),
      onDiagnostic() {},
      onDisconnect() {},
      onError() {},
      onClose() {},
    });

    expect(inner.instances).toHaveLength(1);
    expect(requireInstance(inner.instances, 0).forkOptions).toBeUndefined();
    const identity = createIdentity();
    await control.send(createStartRequest(identity));
    await flushMicrotasks();

    expect(inner.instances).toHaveLength(2);
    expect(requireInstance(inner.instances, 1).forkOptions).toEqual({ emitReady: true });
    expect(prewarmed.readMetrics()).toMatchObject({
      warmHits: 0,
      bootingHits: 0,
      misses: 1,
      slotState: 'booting',
    });

    await prewarmed.dispose();
  });

  it('retires a spare that fails to become ready within startupTimeoutMs without loop-refilling', async () => {
    vi.useFakeTimers();
    const inner = createFakeInnerPort({ autoCloseOnDisconnect: false, autoCloseOnKill: true });
    const prewarmed = createPrewarmedCommandRunnerProcessPort(inner.port, {
      startupTimeoutMs: 500,
      retirementGraceMs: 100,
      retirementCloseDeadlineMs: 300,
    });

    prewarmed.warmUp();
    const spare = requireInstance(inner.instances, 0);
    expect(prewarmed.readMetrics().slotState).toBe('booting');

    await vi.advanceTimersByTimeAsync(500);
    expect(spare.disconnectCalls).toBe(1);
    expect(prewarmed.readMetrics()).toMatchObject({
      retiredUnused: 1,
      retiredStartupTimeout: 1,
      slotState: 'empty',
    });

    await vi.advanceTimersByTimeAsync(100);
    expect(spare.killCalls).toBe(1);
    // 启动超时后不能自动循环拉起，防止损坏 binary 导致进程风暴。
    expect(inner.instances).toHaveLength(1);

    await prewarmed.dispose();
  });

  it('retires an idle ready spare after idleTimeoutMs without refilling', async () => {
    vi.useFakeTimers();
    const inner = createFakeInnerPort();
    const prewarmed = createPrewarmedCommandRunnerProcessPort(inner.port, {
      idleTimeoutMs: 2_000,
      startupTimeoutMs: 1_000,
    });

    prewarmed.warmUp();
    const spare = requireInstance(inner.instances, 0);
    spare.emitReady();
    expect(prewarmed.readMetrics().slotState).toBe('ready');

    await vi.advanceTimersByTimeAsync(1_999);
    expect(prewarmed.readMetrics().slotState).toBe('ready');

    await vi.advanceTimersByTimeAsync(1);
    expect(spare.disconnectCalls).toBe(1);
    expect(prewarmed.readMetrics()).toMatchObject({
      retiredUnused: 1,
      retiredIdleTimeout: 1,
      slotState: 'empty',
    });
    expect(inner.instances).toHaveLength(1);

    await prewarmed.dispose();
  });

  it.each(['close', 'disconnect', 'error', 'unexpected_message'] as const)(
    'marks unclaimed spare dead on %s, retires it, never leaks events, and falls back to cold fork',
    async (failureKind) => {
      const inner = createFakeInnerPort();
      const prewarmed = createPrewarmedCommandRunnerProcessPort(inner.port);

      prewarmed.warmUp();
      const spare = requireInstance(inner.instances, 0);
      spare.emitReady();

      if (failureKind === 'close') spare.emitClose();
      else if (failureKind === 'disconnect') spare.emitDisconnect();
      else if (failureKind === 'error') spare.emitError(new Error('spare boom'));
      else spare.emitMessage({ protocol_version: 1, kind: 'stray_event' });

      expect(prewarmed.readMetrics()).toMatchObject({
        retiredUnused: 1,
        retiredUnclaimedDeath: 1,
        slotState: 'empty',
      });

      const observed: string[] = [];
      prewarmed.fork({
        onMessage: () => observed.push('message'),
        onDiagnostic: () => observed.push('diagnostic'),
        onDisconnect: () => observed.push('disconnect'),
        onError: () => observed.push('error'),
        onClose: () => observed.push('close'),
      });
      // 必须回退冷 fork 到第 2 个实例，且不收到旧备用载体的任何事件。
      expect(inner.instances).toHaveLength(2);
      expect(requireInstance(inner.instances, 1).forkOptions).toBeUndefined();
      expect(observed).toEqual([]);
      expect(prewarmed.readMetrics().misses).toBe(1);

      await prewarmed.dispose();
    },
  );

  it('continuously drains idle spare stderr with bounded observation and zero leakage to the claiming command', async () => {
    const inner = createFakeInnerPort();
    const spareDiagnosticChunks: Uint8Array[] = [];
    const prewarmed = createPrewarmedCommandRunnerProcessPort(inner.port, {
      onSpareDiagnostic: bytes => spareDiagnosticChunks.push(bytes),
    });

    prewarmed.warmUp();
    const spare = requireInstance(inner.instances, 0);
    spare.emitDiagnostic('boot-noise-');
    spare.emitReady();
    // 超过 4 KiB 限额的空闲 stderr 也必须持续消费并截断，绝不堆积或泄漏。
    spare.emitDiagnostic('x'.repeat(8_192));

    const totalSpareBytes = spareDiagnosticChunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
    expect(totalSpareBytes).toBe(4_096);

    const commandDiagnostics: string[] = [];
    const control = prewarmed.fork({
      onMessage() {},
      onDiagnostic: bytes => commandDiagnostics.push(Buffer.from(bytes).toString('utf8')),
      onDisconnect() {},
      onError() {},
      onClose() {},
    });
    // 领取后、send 前的噪声同样归入空闲排空，不进入真实命令诊断流。
    spare.emitDiagnostic('pre-send-noise');
    expect(commandDiagnostics).toEqual([]);

    await control.send(createStartRequest(createIdentity()));
    spare.emitDiagnostic('post-send-diagnostic');
    expect(commandDiagnostics).toEqual(['post-send-diagnostic']);

    await prewarmed.dispose();
  });

  it('starts disposableRunnerHostLifecycle startHandshakeTimer from claim/send rather than earlier idle fork', async () => {
    const root = await createTempRoot();
    vi.useFakeTimers();
    const inner = createFakeInnerPort();
    const prewarmed = createPrewarmedCommandRunnerProcessPort(inner.port, {
      idleTimeoutMs: 60_000,
    });

    prewarmed.warmUp();
    const spare = requireInstance(inner.instances, 0);
    spare.emitReady();
    // 空白载体空闲 25 秒，远超 10 秒的 startHandshakeDeadlineMs。
    await vi.advanceTimersByTimeAsync(25_000);
    expect(prewarmed.readMetrics().slotState).toBe('ready');

    const identity = createIdentity();
    const runtime = createDisposablePipeCommandPreparedRuntime({
      launch: createPipeLaunch(identity),
      artifactOwner: createArtifactOwner(identity),
      artifactPort: createFileCommandOutputArtifactPort({ storageRoot: root }),
      runnerProcess: prewarmed,
      startHandshakeDeadlineMs: 10_000,
      text: {
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 1_000 },
        agentTextProjectionLimits: { maxCharactersPerStream: 2_000, maxLinesPerStream: 200 },
        openWriter: async () => createMemoryTextWriter(),
      },
    });

    const startPromise = runtime.start();
    await spare.firstSend;
    // 领取后经过 9 秒仍未超时，证明计时起点在 claim/send 而非更早的空闲 fork。
    await vi.advanceTimersByTimeAsync(9_000);
    emitNaturalPipeCompletion(spare, identity, 'handshake-from-claim\n');
    expect((await startPromise).status).toBe('running');
    expect(await runtime.terminal).toMatchObject({
      outcome: 'execution_ended',
      termination_cause: 'natural_exit',
    });

    // 再验证一条领取后持续沉默满 10 秒的命令会按期超时失败。
    const silentSpare = requireInstance(inner.instances, 1);
    silentSpare.emitReady();
    const silentIdentity = createIdentity();
    const silentRuntime = createDisposablePipeCommandPreparedRuntime({
      launch: createPipeLaunch(silentIdentity),
      artifactOwner: createArtifactOwner(silentIdentity),
      artifactPort: createFileCommandOutputArtifactPort({ storageRoot: root }),
      runnerProcess: prewarmed,
      startHandshakeDeadlineMs: 10_000,
      text: {
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 1_000 },
        agentTextProjectionLimits: { maxCharactersPerStream: 2_000, maxLinesPerStream: 200 },
        openWriter: async () => createMemoryTextWriter(),
      },
    });
    const silentStart = silentRuntime.start();
    await silentSpare.firstSend;
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await silentStart).status).toBe('terminal');
    expect((await silentRuntime.terminal).outcome).toBe('runtime_failure');

    await prewarmed.dispose();
  });

  it('enforces strict no-resend boundary: cold fallback allowed ONLY before send(), never after send() is invoked', async () => {
    const inner = createFakeInnerPort();
    const prewarmed = createPrewarmedCommandRunnerProcessPort(inner.port, {
      refillTiming: 'on_terminal',
    });

    // 场景 A：claim 之后、send(startRequest) 之前备用载体已确认死亡 -> 允许回退一次冷 fork。
    prewarmed.warmUp();
    const spareA = requireInstance(inner.instances, 0);
    spareA.emitReady();
    const eventsA: string[] = [];
    const controlA = prewarmed.fork({
      onMessage: () => eventsA.push('message'),
      onDiagnostic() {},
      onDisconnect: () => eventsA.push('disconnect'),
      onError: () => eventsA.push('error'),
      onClose: () => eventsA.push('close'),
    });
    spareA.emitDisconnect();
    spareA.emitClose();
    expect(eventsA).toEqual([]);

    const requestA = createStartRequest(createIdentity(), 'echo fallback');
    await controlA.send(requestA);
    expect(inner.instances).toHaveLength(2);
    expect(spareA.sent).toHaveLength(0);
    expect(requireInstance(inner.instances, 1).sent).toEqual([requestA]);
    expect(prewarmed.readMetrics()).toMatchObject({
      warmHits: 0,
      misses: 1,
      retiredUnclaimedDeath: 1,
    });

    // 场景 B1：一旦调用 send(startRequest)，即使 send 本身失败也不得回退重发。
    prewarmed.warmUp();
    const spareB1 = requireInstance(inner.instances, 2);
    spareB1.emitReady();
    spareB1.sendBehavior = () => Promise.reject(new Error('EPIPE during send'));
    const controlB1 = prewarmed.fork({
      onMessage() {},
      onDiagnostic() {},
      onDisconnect() {},
      onError() {},
      onClose() {},
    });
    const requestB1 = createStartRequest(createIdentity(), 'echo must-not-resend-1');
    await expect(controlB1.send(requestB1)).rejects.toThrow('EPIPE during send');
    expect(inner.instances).toHaveLength(3);
    expect(spareB1.sent).toHaveLength(1);

    // 场景 B2：send(startRequest) 成功返回后载体立即崩溃 -> 直接把断连/关闭转发给当前命令，绝不重发。
    prewarmed.warmUp();
    const spareB2 = requireInstance(inner.instances, 3);
    spareB2.emitReady();
    const eventsB2: string[] = [];
    const controlB2 = prewarmed.fork({
      onMessage() {},
      onDiagnostic() {},
      onDisconnect: () => eventsB2.push('disconnect'),
      onError: () => eventsB2.push('error'),
      onClose: () => eventsB2.push('close'),
    });
    const requestB2 = createStartRequest(createIdentity(), 'echo must-not-resend-2');
    await controlB2.send(requestB2);
    spareB2.emitDisconnect();
    spareB2.emitClose();
    expect(eventsB2).toEqual(['disconnect', 'close']);
    expect(spareB2.sent).toHaveLength(1);

    await prewarmed.dispose();
  });

  it('supports configurable refill timing: on_first_frame and on_terminal', async () => {
    const innerFirstFrame = createFakeInnerPort();
    const portFirstFrame = createPrewarmedCommandRunnerProcessPort(innerFirstFrame.port, {
      refillTiming: 'on_first_frame',
    });
    const control1 = portFirstFrame.fork({
      onMessage() {},
      onDiagnostic() {},
      onDisconnect() {},
      onError() {},
      onClose() {},
    });
    const identity1 = createIdentity();
    await control1.send(createStartRequest(identity1));
    await flushMicrotasks();
    // on_first_frame：领取后尚未收到首帧，不提前补位。
    expect(innerFirstFrame.instances).toHaveLength(1);
    requireInstance(innerFirstFrame.instances, 0).emitMessage(parseCommandRunnerEvent({
      protocol_version: 1,
      kind: 'command_runner_started',
      identity: identity1,
      started_at_ms: 100,
    }));
    await flushMicrotasks();
    expect(innerFirstFrame.instances).toHaveLength(2);
    expect(requireInstance(innerFirstFrame.instances, 1).forkOptions).toEqual({ emitReady: true });
    await portFirstFrame.dispose();

    const innerTerminal = createFakeInnerPort();
    const portTerminal = createPrewarmedCommandRunnerProcessPort(innerTerminal.port, {
      refillTiming: 'on_terminal',
    });
    const control2 = portTerminal.fork({
      onMessage() {},
      onDiagnostic() {},
      onDisconnect() {},
      onError() {},
      onClose() {},
    });
    const identity2 = createIdentity();
    await control2.send(createStartRequest(identity2));
    requireInstance(innerTerminal.instances, 0).emitMessage(parseCommandRunnerEvent({
      protocol_version: 1,
      kind: 'command_runner_started',
      identity: identity2,
      started_at_ms: 100,
    }));
    await flushMicrotasks();
    // on_terminal：收到 started 后仍不补位，直到 terminal 到达。
    expect(innerTerminal.instances).toHaveLength(1);
    emitNaturalPipeCompletion(requireInstance(innerTerminal.instances, 0), identity2, 'done\n');
    await flushMicrotasks();
    expect(innerTerminal.instances).toHaveLength(2);
    expect(requireInstance(innerTerminal.instances, 1).forkOptions).toEqual({ emitReady: true });
    await portTerminal.dispose();
  });

  it('handles 4-concurrent burst (COMMAND_MINIMUM_ACTIVE_EXECUTION_LIMIT = 4) with strict single-spare cap and isolated outputs', async () => {
    // 1) 同 tick 同步 4 并发突发：1 warm hit + 3 cold misses，且微任务合并后仅补位 1 个备用载体。
    const syncInner = createFakeInnerPort();
    const syncPrewarmed = createPrewarmedCommandRunnerProcessPort(syncInner.port);
    syncPrewarmed.warmUp();
    requireInstance(syncInner.instances, 0).emitReady();
    const syncControls = Array.from({ length: COMMAND_MINIMUM_ACTIVE_EXECUTION_LIMIT }, () => (
      syncPrewarmed.fork({
        onMessage() {},
        onDiagnostic() {},
        onDisconnect() {},
        onError() {},
        onClose() {},
      })
    ));
    await Promise.all(syncControls.map((control, index) => (
      control.send(createStartRequest(createIdentity(), `echo sync-burst-${index}`))
    )));
    await flushMicrotasks();
    expect(syncInner.instances).toHaveLength(COMMAND_MINIMUM_ACTIVE_EXECUTION_LIMIT + 1);
    expect(requireInstance(syncInner.instances, 4).forkOptions).toEqual({ emitReady: true });
    expect(syncPrewarmed.readMetrics()).toMatchObject({
      warmHits: 1,
      bootingHits: 0,
      misses: 3,
      slotState: 'booting',
    });
    await syncPrewarmed.dispose();

    // 2) 穿过真实 owner + prepared runtime 的 4 并发突发：全部成功、输出隔离、仍只保留 1 个备用槽。
    const root = await createTempRoot();
    const inner = createFakeInnerPort();
    const prewarmed = createPrewarmedCommandRunnerProcessPort(inner.port);
    const ownerGenerationId = CommandOwnerGenerationIdSchema.parse(`command_owner_${randomUUID()}`);
    const owner = createLocalCommandExecutionOwner({
      generationId: ownerGenerationId,
      maximumActiveExecutions: COMMAND_MINIMUM_ACTIVE_EXECUTION_LIMIT,
      createProcessHandle: () => CommandProcessHandleSchema.parse(`command_process_${randomUUID()}`),
    });

    prewarmed.warmUp();
    requireInstance(inner.instances, 0).emitReady();

    const artifactPort = createFileCommandOutputArtifactPort({ storageRoot: root });
    const identities = Array.from(
      { length: COMMAND_MINIMUM_ACTIVE_EXECUTION_LIMIT },
      () => createIdentity(ownerGenerationId),
    );
    const startPromises = identities.map((identity, index) => {
      const reservation = owner.reserve({ identity, mode: 'pipe' });
      expect(reservation.status).toBe('reserved');
      if (reservation.status !== 'reserved') throw new Error('unexpected reservation failure');
      return owner.claimAndStart({
        binding: reservation.binding,
        prepareRuntime: () => createDisposablePipeCommandPreparedRuntime({
          launch: createPipeLaunch(identity, `echo burst-${index}`),
          artifactOwner: createArtifactOwner(identity),
          artifactPort,
          runnerProcess: prewarmed,
          text: {
            currentLogicalLineLimits: { maxCharactersPerCurrentLine: 1_000 },
            agentTextProjectionLimits: { maxCharactersPerStream: 2_000, maxLinesPerStream: 200 },
            openWriter: async () => createMemoryTextWriter(),
          },
        }),
      });
    });

    // 等待全部 4 条命令各自完成 output session 创建并向各自 runner 发出 startRequest。
    await vi.waitFor(() => {
      const sentCount = inner.instances.filter(item => item.sent.length === 1).length;
      expect(sentCount).toBe(COMMAND_MINIMUM_ACTIVE_EXECUTION_LIMIT);
    });
    await flushMicrotasks();

    // 4 条并发执行 + 严格 1 个补位备用载体 = 共 5 个实例。
    expect(inner.instances).toHaveLength(COMMAND_MINIMUM_ACTIVE_EXECUTION_LIMIT + 1);
    const refilledSpare = inner.instances.find(item => item.sent.length === 0);
    expect(refilledSpare?.forkOptions).toEqual({ emitReady: true });
    const metrics = prewarmed.readMetrics();
    expect(metrics.warmHits).toBe(1);
    expect(metrics.warmHits + metrics.bootingHits + metrics.misses).toBe(
      COMMAND_MINIMUM_ACTIVE_EXECUTION_LIMIT,
    );
    expect(metrics.slotState).toBe('booting');

    for (const instance of inner.instances) {
      const startRequest = instance.sent[0];
      if (!startRequest || startRequest.kind !== 'command_runner_start') continue;
      emitNaturalPipeCompletion(
        instance,
        startRequest.launch.proposal.identity,
        `burst-out:${startRequest.launch.proposal.command}\n`,
      );
    }
    const settled = await Promise.all(startPromises);
    expect(settled.every(item => item.status === 'running' || item.status === 'terminal')).toBe(true);
    await owner.endAndWait();
    await prewarmed.dispose();
  });

  it('awaits all retiring and idle spares to close on dispose() and prevents post-dispose refills', async () => {
    vi.useFakeTimers();
    const inner = createFakeInnerPort({ autoCloseOnDisconnect: false, autoCloseOnKill: false });
    const prewarmed = createPrewarmedCommandRunnerProcessPort(inner.port, {
      retirementGraceMs: 100,
      retirementCloseDeadlineMs: 1_000,
    });

    prewarmed.warmUp();
    const spare = requireInstance(inner.instances, 0);
    spare.emitReady();

    let disposed = false;
    const rawDisposePromise = prewarmed.dispose();
    expect(prewarmed.dispose()).toBe(rawDisposePromise);
    const trackedDispose = rawDisposePromise.then(() => { disposed = true; });
    expect(spare.disconnectCalls).toBe(1);
    expect(disposed).toBe(false);

    // 宽限期满后仍未退出，升级为 kill；只有收到真实 close 后 dispose 才提前结束。
    await vi.advanceTimersByTimeAsync(100);
    expect(spare.killCalls).toBe(1);
    expect(disposed).toBe(false);

    spare.emitClose();
    await trackedDispose;
    expect(disposed).toBe(true);
    expect(prewarmed.readMetrics()).toMatchObject({
      retiredUnused: 1,
      retiredOnDispose: 1,
      slotState: 'disposed',
    });

    // dispose 后再触发 warmUp 不得拉起孤儿进程。
    prewarmed.warmUp();
    expect(inner.instances).toHaveLength(1);
  });
});

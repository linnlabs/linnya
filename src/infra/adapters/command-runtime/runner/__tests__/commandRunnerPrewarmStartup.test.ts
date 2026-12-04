import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseCommandRunnerEvent } from '@app/schemas/commands';

import type { CommandRunnerProcessHandlers } from '../../../../../domains/commands';
import { createNodeCommandRunnerProcessPort } from '../createNodeCommandRunnerProcessPort';
import {
  COMMAND_RUNNER_EMIT_READY_ARG,
  COMMAND_RUNNER_READY_FRAME,
  isCommandRunnerReadyFrame,
} from '../definitions/commandRunnerReadyFrame';
import { prewarmCommandRunnerSchemas } from '../functions/prewarmCommandRunnerSchemas';
import { startNodeCommandRunnerProcess } from '../orchestration/startNodeCommandRunnerProcess';
import { rejectUnavailableCommandRunnerPtyLaunch } from '../orchestration/runCommandRunnerProcess';

const childProcess = vi.hoisted(() => ({ fork: vi.fn() }));

vi.mock('node:child_process', () => ({ fork: childProcess.fork }));

class FakeNodeChild extends EventEmitter {
  readonly stderr = new PassThrough();
  connected = true;

  send(_message: unknown, callback: (error: Error | null) => void): void {
    callback(null);
  }

  disconnect(): void {
    this.connected = false;
  }

  kill(): boolean {
    return true;
  }
}

const FORBIDDEN_REQUEST_TOKENS = Object.freeze([
  'conversation_id',
  'agent_run_id',
  'origin_tool_call_id',
  'command_execution_id',
  'owner_generation_id',
  'permission',
  'cwd',
  'conversation_root',
  'command',
  'LINNYA_INTERNAL_',
  'secret',
  'token',
]);

describe('command runner prewarm startup & ready frame', () => {
  beforeEach(() => {
    childProcess.fork.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('strictly validates COMMAND_RUNNER_READY_FRAME and rejects events or extra fields', () => {
    expect(isCommandRunnerReadyFrame(COMMAND_RUNNER_READY_FRAME)).toBe(true);
    expect(isCommandRunnerReadyFrame({ protocol_version: 1, kind: 'command_runner_ready' })).toBe(true);
    expect(isCommandRunnerReadyFrame({
      protocol_version: 1,
      kind: 'command_runner_ready',
      extra: true,
    })).toBe(false);
    expect(isCommandRunnerReadyFrame({ protocol_version: 2, kind: 'command_runner_ready' })).toBe(false);
    expect(isCommandRunnerReadyFrame(null)).toBe(false);
    expect(isCommandRunnerReadyFrame('command_runner_ready')).toBe(false);
    expect(isCommandRunnerReadyFrame(parseCommandRunnerEvent({
      protocol_version: 1,
      kind: 'command_runner_started',
      identity: {
        conversation_id: 'conv-1',
        agent_run_id: 'run-1',
        origin_tool_call_id: 'call-1',
        command_execution_id: 'command_execution_00000000-0000-4000-8000-000000000001',
        owner_generation_id: 'command_owner_00000000-0000-4000-8000-000000000001',
        created_at_ms: 1,
      },
      started_at_ms: 1,
    }))).toBe(false);
  });

  it('prewarms start request and event Zod schemas on both darwin and win32 with static non-user samples', () => {
    expect(() => prewarmCommandRunnerSchemas('darwin')).not.toThrow();
    expect(() => prewarmCommandRunnerSchemas('win32')).not.toThrow();
  });

  it('emits COMMAND_RUNNER_READY_FRAME before consuming messages only when --emit-ready is passed', () => {
    const events: string[] = [];
    const sentMessages: unknown[] = [];
    const messageListeners: Array<(...args: unknown[]) => void> = [];
    const disconnectListeners: Array<(...args: unknown[]) => void> = [];

    const originalSend = process.send;
    const originalConnected = Object.getOwnPropertyDescriptor(process, 'connected');
    const originalExitCode = process.exitCode;
    const disconnectSpy = vi.fn();

    Object.defineProperty(process, 'connected', { value: true, configurable: true });
    process.send = ((message: unknown, callback?: (error: Error | null) => void) => {
      events.push('send');
      sentMessages.push(message);
      callback?.(null);
      return true;
    }) as typeof process.send;
    const onSpy = vi.spyOn(process, 'on').mockImplementation(((event: string, listener: (...args: unknown[]) => void) => {
      if (event === 'message') {
        events.push('on:message');
        messageListeners.push(listener);
      }
      return process;
    }) as typeof process.on);
    const onceSpy = vi.spyOn(process, 'once').mockImplementation(((event: string, listener: (...args: unknown[]) => void) => {
      if (event === 'disconnect') {
        events.push('once:disconnect');
        disconnectListeners.push(listener);
      }
      return process;
    }) as typeof process.once);
    const procDisconnectSpy = vi.spyOn(process, 'disconnect').mockImplementation(disconnectSpy);

    try {
      const launchers = {
        launchOwnedPipeProcess: vi.fn(),
        launchOwnedPtyProcess: rejectUnavailableCommandRunnerPtyLaunch,
      };
      startNodeCommandRunnerProcess(launchers, {
        argv: ['node', 'runner.cjs', '{}', COMMAND_RUNNER_EMIT_READY_ARG],
      });

      expect(sentMessages).toEqual([COMMAND_RUNNER_READY_FRAME]);
      expect(events).toEqual(['send', 'on:message', 'once:disconnect']);
      expect(messageListeners).toHaveLength(1);
      expect(disconnectListeners).toHaveLength(1);

      // 不带 --emit-ready 时保持原有协议，不发送 ready 帧。
      events.length = 0;
      sentMessages.length = 0;
      startNodeCommandRunnerProcess(launchers, {
        argv: ['node', 'runner.cjs', '{}'],
      });
      expect(sentMessages).toEqual([]);
      expect(events).toEqual(['on:message', 'once:disconnect']);
    } finally {
      onSpy.mockRestore();
      onceSpy.mockRestore();
      procDisconnectSpy.mockRestore();
      process.send = originalSend;
      if (originalConnected) Object.defineProperty(process, 'connected', originalConnected);
      process.exitCode = originalExitCode;
    }
  });

  it('locks createNodeCommandRunnerProcessPort fork argv & env to host-level facts with zero request leakage', () => {
    childProcess.fork.mockImplementation(() => new FakeNodeChild());
    const port = createNodeCommandRunnerProcessPort({
      runnerPath: '/runtime/commandRunnerProcess.cjs',
      nodeExecutablePath: '/runtime/node',
      helperEnvironment: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
      platformRuntime: { schema_version: 1, platform: 'darwin' },
    });
    const handlers: CommandRunnerProcessHandlers = {
      onMessage() {},
      onDiagnostic() {},
      onDisconnect() {},
      onError() {},
      onClose() {},
    };

    port.fork(handlers);
    port.fork(handlers, { emitReady: true });

    expect(childProcess.fork).toHaveBeenCalledTimes(2);
    for (const call of childProcess.fork.mock.calls) {
      const [, argv, options] = call as [
        string,
        readonly string[],
        { readonly env: Readonly<Record<string, string>>; readonly execArgv: readonly string[] },
      ];
      expect(options.execArgv).toEqual([]);
      const serializedArgv = argv.join(' ');
      const serializedEnv = Object.entries(options.env)
        .map(([key, value]) => `${key}=${value}`)
        .join('\n');
      for (const forbidden of FORBIDDEN_REQUEST_TOKENS) {
        expect(serializedArgv).not.toContain(forbidden);
        expect(serializedEnv).not.toContain(forbidden);
      }
      expect(Object.keys(options.env)).toEqual(['PATH']);
    }
  });
});

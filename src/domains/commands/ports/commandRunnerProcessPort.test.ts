import { describe, expect, it } from 'vitest';

import type {
  CommandRunnerProcessControl,
  CommandRunnerProcessForkOptions,
  CommandRunnerProcessHandlers,
  CommandRunnerProcessPort,
} from './commandRunnerProcessPort';

const FORBIDDEN_REQUEST_SCOPED_FIELDS = Object.freeze([
  'conversation_id',
  'agent_run_id',
  'origin_tool_call_id',
  'command_execution_id',
  'owner_generation_id',
  'permission',
  'base_level',
  'effective_level',
  'cwd',
  'conversation_root',
  'command',
  'LINNYA_INTERNAL_',
]);

interface CapturedForkInvocation {
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly options?: CommandRunnerProcessForkOptions;
}

function createHostOnlyBlankCarrierPort(input: {
  readonly platformRuntimeJson: string;
  readonly helperEnvironment: Readonly<Record<string, string>>;
  readonly invocations: CapturedForkInvocation[];
}): CommandRunnerProcessPort {
  const frozenEnvironment = Object.freeze({ ...input.helperEnvironment });
  return Object.freeze({
    fork(
      _handlers: CommandRunnerProcessHandlers,
      options?: CommandRunnerProcessForkOptions,
    ): CommandRunnerProcessControl {
      const argv = options?.emitReady
        ? [input.platformRuntimeJson, '--emit-ready']
        : [input.platformRuntimeJson];
      input.invocations.push({
        argv,
        env: { ...frozenEnvironment },
        options,
      });
      return Object.freeze({
        async send() {},
        disconnect() {},
        kill() {},
      });
    },
  });
}

function assertZeroRequestScopedData(invocation: CapturedForkInvocation): void {
  const serializedArgv = invocation.argv.join(' ');
  const serializedEnv = Object.entries(invocation.env)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  for (const forbidden of FORBIDDEN_REQUEST_SCOPED_FIELDS) {
    expect(serializedArgv).not.toContain(forbidden);
    expect(serializedEnv).not.toContain(forbidden);
  }
}

describe('CommandRunnerProcessPort blank carrier contract', () => {
  it('空白载体 fork 的 argv 与 env 仅包含宿主级静态事实，零会话/运行/权限/cwd/token 字段', () => {
    const invocations: CapturedForkInvocation[] = [];
    const port = createHostOnlyBlankCarrierPort({
      platformRuntimeJson: JSON.stringify({ schema_version: 1, platform: 'darwin' }),
      helperEnvironment: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
      invocations,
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

    expect(invocations).toHaveLength(2);
    expect(invocations[0]?.argv).toEqual([JSON.stringify({ schema_version: 1, platform: 'darwin' })]);
    expect(invocations[1]?.argv).toEqual([
      JSON.stringify({ schema_version: 1, platform: 'darwin' }),
      '--emit-ready',
    ]);
    for (const invocation of invocations) {
      expect(Object.keys(invocation.env)).toEqual(['PATH']);
      assertZeroRequestScopedData(invocation);
    }
  });
});

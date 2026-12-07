import {
  parseCommandRunnerEvent,
  parseCommandRunnerRequest,
} from '@app/schemas/commands';

const PREWARM_IDENTITY = Object.freeze({
  conversation_id: 'prewarm-conversation',
  agent_run_id: 'prewarm-agent-run',
  origin_tool_call_id: 'prewarm-tool-call',
  command_execution_id: 'command_execution_00000000-0000-4000-8000-000000000000',
  owner_generation_id: 'command_owner_00000000-0000-4000-8000-000000000000',
  created_at_ms: 0,
});

const PREWARM_PERMISSION = Object.freeze({
  protocol_version: 1 as const,
  kind: 'command_permission_snapshot' as const,
  identity: PREWARM_IDENTITY,
  base_level: 'standard' as const,
  effective_level: 'standard' as const,
  grant_source: 'global_setting' as const,
  internal_data_access: 'denied' as const,
});

const PREWARM_MACOS_SHELL = Object.freeze({
  platform: 'macos' as const,
  shell_semantics_id: 'zsh',
  shell_version: '5.9',
  snapshot_revision: 'prewarm-revision',
  output_text_encoding: 'utf-8' as const,
  command_invocation_profile_id: 'plain-v1' as const,
  executable_path: '/bin/zsh',
  argv_prefix: Object.freeze(['-f', '-c']),
});

const PREWARM_WINDOWS_SHELL = Object.freeze({
  platform: 'windows' as const,
  shell_semantics_id: 'powershell-5.1',
  shell_version: '5.1',
  snapshot_revision: 'prewarm-revision',
  output_text_encoding: 'utf-8' as const,
  command_invocation_profile_id: 'powershell-utf8-v1' as const,
  executable_path: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  argv_prefix: Object.freeze(['-NoLogo', '-NoProfile', '-NonInteractive', '-Command']),
});

const PREWARM_OUTPUT_BYTES = new Uint8Array([0x20]);
const PREWARM_SPACE_SHA256 = '36a9e7f1c95b82ffb99743e0c5c4ce95d83c9a430aac59f84ef3cbfab6145068';
const PREWARM_EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

function createPrewarmStartRequestSample(platform: NodeJS.Platform) {
  const isWindows = platform === 'win32';
  const workingDirectory = isWindows ? 'C:\\prewarm' : '/prewarm';
  return {
    protocol_version: 1 as const,
    kind: 'command_runner_start' as const,
    launch: {
      protocol_version: 1 as const,
      kind: 'pipe_command_launch_snapshot' as const,
      mode: 'pipe' as const,
      stdin: 'closed' as const,
      conversation_root: workingDirectory,
      proposal: {
        protocol_version: 1 as const,
        kind: 'shell_command_proposal' as const,
        identity: PREWARM_IDENTITY,
        command: 'true',
        cwd: workingDirectory,
        permission: PREWARM_PERMISSION,
      },
      permission: PREWARM_PERMISSION,
      shell: isWindows ? PREWARM_WINDOWS_SHELL : PREWARM_MACOS_SHELL,
      environment: {
        revision: 'prewarm-revision',
        entries: { PATH: isWindows ? 'C:\\Windows\\System32' : '/usr/bin:/bin' },
      },
      lifecycle_policy: 'terminate_with_run' as const,
      hard_timeout_ms: 1_000,
    },
    direct_raw_output: {
      mode: 'pipe' as const,
      stdout_path: isWindows ? 'C:\\prewarm\\stdout.bin' : '/prewarm/stdout.bin',
      stderr_path: isWindows ? 'C:\\prewarm\\stderr.bin' : '/prewarm/stderr.bin',
    },
  };
}

const PREWARM_STARTED_EVENT_SAMPLE = Object.freeze({
  protocol_version: 1 as const,
  kind: 'command_runner_started' as const,
  identity: PREWARM_IDENTITY,
  started_at_ms: 0,
});

const PREWARM_OUTPUT_EVENT_SAMPLE = Object.freeze({
  protocol_version: 1 as const,
  kind: 'command_runner_output' as const,
  identity: PREWARM_IDENTITY,
  channel: 'stdout' as const,
  sequence: 0,
  bytes: PREWARM_OUTPUT_BYTES,
});

const PREWARM_RAW_PROGRESS_EVENT_SAMPLE = Object.freeze({
  protocol_version: 1 as const,
  kind: 'command_runner_raw_progress' as const,
  identity: PREWARM_IDENTITY,
  channel: 'stdout' as const,
  persisted_bytes: 1,
});

const PREWARM_TERMINAL_EVENT_SAMPLE = Object.freeze({
  protocol_version: 1 as const,
  kind: 'command_runner_terminal' as const,
  terminal: Object.freeze({
    protocol_version: 1 as const,
    kind: 'command_execution_terminal' as const,
    identity: PREWARM_IDENTITY,
    settled_at_ms: 0,
    outcome: 'execution_ended' as const,
    termination_cause: 'natural_exit' as const,
    process_exit: Object.freeze({
      status: 'observed' as const,
      exit_code: 0,
      signal: null,
    }),
    output_drain: Object.freeze({ status: 'complete' as const }),
    tree_cleanup: Object.freeze({ status: 'succeeded' as const }),
    resource_release: Object.freeze({ status: 'succeeded' as const }),
  }),
  output_sources: Object.freeze({
    mode: 'pipe' as const,
    stdout: Object.freeze({
      source_completion: 'complete' as const,
      next_sequence: 1,
      observed_bytes: 1,
      direct_raw_write: Object.freeze({
        status: 'persisted' as const,
        inline_delivered_bytes: 1,
        persisted_bytes: 1,
        sha256: PREWARM_SPACE_SHA256,
      }),
    }),
    stderr: Object.freeze({
      source_completion: 'complete' as const,
      next_sequence: 0,
      observed_bytes: 0,
      direct_raw_write: Object.freeze({
        status: 'persisted' as const,
        inline_delivered_bytes: 0,
        persisted_bytes: 0,
        sha256: PREWARM_EMPTY_SHA256,
      }),
    }),
  }),
});

/**
 * 在空白 runner 预热空闲期（以及构建期只读编译缓存生成阶段），使用固定无用户数据的样例
 * 触发一次 start 请求与 started/output/terminal 事件的 Zod parse，把 V8 惰性编译与
 * Zod JIT 成本移出首条真实命令的关键路径。
 */
export function prewarmCommandRunnerSchemas(
  platform: NodeJS.Platform = process.platform,
): void {
  parseCommandRunnerRequest(createPrewarmStartRequestSample(platform));
  parseCommandRunnerEvent(PREWARM_STARTED_EVENT_SAMPLE);
  parseCommandRunnerEvent(PREWARM_OUTPUT_EVENT_SAMPLE);
  parseCommandRunnerEvent(PREWARM_RAW_PROGRESS_EVENT_SAMPLE);
  parseCommandRunnerEvent(PREWARM_TERMINAL_EVENT_SAMPLE);
}

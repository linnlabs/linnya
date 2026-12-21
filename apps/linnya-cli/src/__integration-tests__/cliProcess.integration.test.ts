import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  ConversationControlCapabilitySchema,
  ConversationControlConnectionDescriptorSchema,
} from '@app/schemas';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupCliBridges, createScriptedBridge, runCliProcess } from './__test-helpers__/scriptedCliBridge';

afterEach(cleanupCliBridges);

/** 不提供审计能力的 Host；源码 Host 的 off 不属于这种情况。 */
const CAPABILITIES_WITHOUT_AUDIT = ConversationControlCapabilitySchema.options
  .filter(capability => !['audit', 'audit_level'].includes(capability));

// 每条都启动真实 CLI 子进程并加载 tsx，ci:local 并发负载下会超过默认 5 秒。
describe('linnya CLI real process -> scripted bridge', { timeout: 30_000 }, () => {
  it.each([
    ['send', 'research'],
    ['send', 'research', '--project', '   '],
    ['send', 'research', '--conversation', 'conversation-1'],
  ])('缺少项目时真实子进程在接纳前拒绝：%j', async (...args) => {
    const bridge = await createScriptedBridge(() => {
      throw new Error('Missing-project requests must never reach admission');
    });
    const result = await runCliProcess(args, bridge.connectionFile);
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe('');
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: { code: 'invalid_request', message: expect.stringContaining('send requires --project') },
    });
    expect(bridge.receivedCommands).toEqual([]);
  });
  it('旧协议连接在命令执行前明确拒绝，不把新审计字段误当传输损坏', async () => {
    const bridge = await createScriptedBridge(() => { throw new Error('must not execute'); });
    const descriptor = ConversationControlConnectionDescriptorSchema.parse(
      JSON.parse(await fs.readFile(bridge.connectionFile, 'utf8')),
    );
    await fs.writeFile(bridge.connectionFile, JSON.stringify({ ...descriptor, protocol_version: 6 }), { mode: 0o600 });
    const result = await runCliProcess(['audit', 'conversation-1'], bridge.connectionFile);
    expect(result.exitCode).toBe(4);
    expect(JSON.parse(result.stderr)).toMatchObject({ error: { code: 'protocol_incompatible' } });
    expect(bridge.receivedCommands).toEqual([]);
  });

  it('doctor 接受新增能力并报告双方身份，输出不泄露连接凭据', async () => {
    const bridge = await createScriptedBridge(() => { throw new Error('doctor must not mutate'); });
    const result = await runCliProcess(['doctor'], bridge.connectionFile);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: true, app: { version: '0.0.38' } });
    expect(result.stdout).toContain('future_additive_capability');
    expect(result.stdout).not.toContain('d'.repeat(64));
    expect(result.stdout).not.toContain(bridge.connectionFile);
    expect(bridge.receivedCommands).toEqual([]);
  });

  it('App 握手没有 audit 时，audit 在发出命令前以 capability_unavailable 拒绝并说明生产限制', async () => {
    const bridge = await createScriptedBridge(
      () => { throw new Error('audit must be rejected before it reaches the App'); },
      CAPABILITIES_WITHOUT_AUDIT,
    );
    const result = await runCliProcess(['audit', 'conversation-1', '--run', 'run-1'], bridge.connectionFile);
    expect(result.exitCode).toBe(7);
    expect(result.stdout).toBe('');
    expect(JSON.parse(result.stderr)).toMatchObject({
      ok: false,
      command: 'audit',
      error: {
        code: 'capability_unavailable',
        retryable: false,
        message: '生产环境不提供审计',
      },
    });
    expect(bridge.receivedCommands).toEqual([]);
  });

  it('doctor 列出握手缺席的能力及原因；能力齐全时列表为空', async () => {
    const withoutAudit = await createScriptedBridge(() => null, CAPABILITIES_WITHOUT_AUDIT);
    const degraded = await runCliProcess(['doctor'], withoutAudit.connectionFile);
    expect(degraded.exitCode).toBe(0);
    expect(JSON.parse(degraded.stdout)).toMatchObject({
      ok: true,
      unavailable_capabilities: [
        { capability: 'audit', reason: '生产环境不提供审计' },
        { capability: 'audit_level', reason: '生产环境不提供审计' },
      ],
    });

    const complete = await createScriptedBridge(() => null, ConversationControlCapabilitySchema.options);
    const healthy = await runCliProcess(['doctor'], complete.connectionFile);
    expect(healthy.exitCode).toBe(0);
    expect(JSON.parse(healthy.stdout)).toMatchObject({ ok: true, unavailable_capabilities: [] });
    expect(withoutAudit.receivedCommands).toEqual([]);
    expect(complete.receivedCommands).toEqual([]);
  }, 30_000);

  it('非法能力类型仍在握手阶段被拒绝', async () => {
    const bridge = await createScriptedBridge(() => null, ['projects', 42]);
    const result = await runCliProcess(['projects'], bridge.connectionFile);
    expect(result.exitCode).toBe(4);
    expect(JSON.parse(result.stderr)).toMatchObject({ error: { code: 'protocol_incompatible' } });
    expect(bridge.receivedCommands).toEqual([]);
  });

  it.each([true, false])('stop 丢失响应只重试同一 run，显式 run=%s', async explicitRun => {
    let attempts = 0;
    const bridge = await createScriptedBridge((request, response) => {
      if (request.command === 'status') {
        return { schema_version: 1, ok: true, command: 'status', conversation_id: 'conversation-1',
          run: { conversation_id: 'conversation-1', run_id: attempts === 0 ? 'run-original' : 'run-new',
            turn_id: 'turn-1', execution_id: 'execution-1', agent_id: 'slides_agent', status: 'running',
            started_at: 1, updated_at: 1, command_approvals: [], result_available: false } };
      }
      if (request.command !== 'stop') throw new Error('expected exact stop');
      attempts += 1;
      if (attempts === 1) response.destroy();
      return { schema_version: 1, ok: true, command: 'stop', conversation_id: 'conversation-1',
        run_id: 'run-original', outcome: 'cancelled', requested_reason: 'CLI stop', completed_at: 140 };
    });
    const result = await runCliProcess(['stop', 'conversation-1', ...(explicitRun ? ['--run', 'run-original'] : [])], bridge.connectionFile);
    expect(result.exitCode).toBe(0);
    const stops = bridge.receivedCommands.filter(request => request.command === 'stop');
    expect(stops).toHaveLength(2);
    expect(stops.every(request => request.expected_run_id === 'run-original')).toBe(true);
    expect(bridge.receivedCommands.filter(request => request.command === 'status')).toHaveLength(explicitRun ? 0 : 1);
  });

  // 上限沿用本组的 30 秒：后端故意拖 5.2 秒，超过客户端给只读请求的默认 5 秒，才能证明 stop 按自己的 --timeout 等待；
  // 再加真实子进程和 tsx 的启动。曾单独设过 10 秒，比只有启动开销的兄弟用例还紧。
  it('stop 等待超过旧 5 秒限制的后端收尾', async () => {
    const bridge = await createScriptedBridge(async request => {
      if (request.command !== 'stop') throw new Error('expected exact stop');
      await new Promise(resolve => setTimeout(resolve, 5200));
      return { schema_version: 1, ok: true, command: 'stop', conversation_id: 'conversation-1',
        run_id: 'run-original', outcome: 'cancelled', requested_reason: 'CLI stop', completed_at: 140 };
    });
    const result = await runCliProcess(['stop', 'conversation-1', '--run', 'run-original', '--timeout', '8000'], bridge.connectionFile);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ outcome: 'cancelled' });
    expect(bridge.receivedCommands).toHaveLength(1);
  });

  it('一并确认超时后关闭仍在等待答复的连接，不重复发起请求', async () => {
    let disconnected = false;
    const bridge = await createScriptedBridge((_request, response) => new Promise<void>(resolve => {
      response.once('close', () => {
        disconnected = !response.writableFinished;
        resolve();
      });
    }));
    const result = await runCliProcess([
      'tools', 'call', 'core_cli', '--project', 'project-1', '--args-json', '{"argv":["needs","confirm"]}', '--timeout', '300',
    ], bridge.connectionFile);
    expect(JSON.parse(result.stderr)).toMatchObject({ error: { code: 'transport_failure' } });
    expect(bridge.receivedCommands).toMatchObject([{ command: 'tools', action: 'call', tool_name: 'core_cli' }]);
    expect(disconnected).toBe(true);
  });

  it.each([['--help'], ['-h'], ['--', '--help']])('帮助可离线使用：%j', async (...args) => {
    const result = await runCliProcess(args, '/missing/connection.json');
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('doctor');
  });

  it('真实子进程查询严格受限的 Workspace 工具目录', async () => {
    const bridge = await createScriptedBridge(request => {
      if (request.command !== 'tools' || request.action !== 'list') {
        throw new Error('expected tools list command');
      }
      return {
        schema_version: 1,
        ok: true,
        command: 'tools',
        action: 'list',
        tools: [{
          name: 'read_file',
          description: 'Read one Workspace file',
        }],
      };
    });
    const result = await runCliProcess(['tools', 'list'], bridge.connectionFile);

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toMatchObject({
      command: 'tools',
      action: 'list',
      tools: [{ name: 'read_file' }],
    });
    expect(bridge.receivedCommands).toEqual([{
      schema_version: 1,
      command: 'tools',
      action: 'list',
    }]);
  });

  it('真实子进程列举可用于写入的项目 ID', async () => {
    const bridge = await createScriptedBridge(request => {
      if (request.command !== 'projects') throw new Error('expected projects command');
      return { schema_version: 1, ok: true, command: 'projects', action: 'list',
        projects: [{ project_id: 'project-1', name: '演示文稿' }] };
    });
    const result = await runCliProcess(['projects'], bridge.connectionFile);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toMatchObject({
      command: 'projects', action: 'list', projects: [{ project_id: 'project-1', name: '演示文稿' }],
    });
    expect(bridge.receivedCommands).toEqual([{ schema_version: 1, command: 'projects', action: 'list' }]);
  });

  it.each([['create', 'Research'], ['delete', 'project-1', '--yes']])('项目写入丢失响应不自动重试：%j', async (...args) => {
    const bridge = await createScriptedBridge((_request, response) => { response.destroy(); });
    const result = await runCliProcess(['projects', ...args], bridge.connectionFile);
    expect(result.exitCode).toBe(3);
    expect(JSON.parse(result.stderr)).toMatchObject({ error: { code: 'stale_connection' } });
    expect(bridge.receivedCommands).toHaveLength(1);
  });

  it('项目子动作响应不匹配时拒绝成功输出', async () => {
    const bridge = await createScriptedBridge(() => ({
      schema_version: 1, ok: true, command: 'projects', action: 'list', projects: [],
    }));
    const result = await runCliProcess(['projects', 'create', 'Research'], bridge.connectionFile);
    expect(result.exitCode).toBe(4);
    expect(JSON.parse(result.stderr)).toMatchObject({ error: { code: 'protocol_incompatible' } });
    expect(bridge.receivedCommands).toHaveLength(1);
  });

  it('真实子进程查询当前 App 的可调用模型', async () => {
    const bridge = await createScriptedBridge(request => {
      if (request.command !== 'models') throw new Error('expected models command');
      return {
        schema_version: 1,
        ok: true,
        command: 'models',
        chat: [{
          model_config_id: 'model-config-1',
          model_name: 'gpt-5.6-sol',
          display_name: 'GPT-5.6 Sol',
          catalog_source: 'account',
          available: true,
          input_support: { user_image: true, tool_result_image: true },
        }],
        image_generation: [],
      };
    });
    const result = await runCliProcess(['models'], bridge.connectionFile);

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toMatchObject({
      command: 'models',
      chat: [{ model_config_id: 'model-config-1' }],
    });
    expect(bridge.receivedCommands).toEqual([{ schema_version: 1, command: 'models' }]);
  });

  it('真实子进程完成握手、发送命令并只输出 accepted receipt', async () => {
    const bridge = await createScriptedBridge(request => {
      if (request.command !== 'send') throw new Error('expected send command');
      return {
        schema_version: 1,
        ok: true,
        command: 'send',
        receipt: {
          conversation_id: 'conversation-1',
          user_message_id: 'event-1',
          turn_id: 'turn-1',
          run_id: 'run-1',
          execution_id: 'execution-1',
          agent_id: 'plugin_agent_fixture',
          accepted_at: 100,
        },
      };
    });
    const result = await runCliProcess([
      'send', '生成一份三页产品介绍 PPT', '--agent', 'plugin_agent_fixture',
      '--project', 'project-1',
      '--image-model', 'chatgpt-subscription-gpt-image-2',
    ], bridge.connectionFile);

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: true,
      command: 'send',
      receipt: { run_id: 'run-1', agent_id: 'plugin_agent_fixture' },
    });
    expect(bridge.receivedCommands).toMatchObject([{
      command: 'send',
      message: '生成一份三页产品介绍 PPT',
      selected_agent_id: 'plugin_agent_fixture',
      image_generation_model_id: 'chatgpt-subscription-gpt-image-2',
      project_id: 'project-1',
    }]);
  });

  it('真实子进程按运行环境识别是哪个 Agent 在调用：识别不出或嵌套时不猜，显式指定优先', async () => {
    const bridge = await createScriptedBridge(request => {
      if (request.command !== 'send') throw new Error('expected send command');
      return {
        schema_version: 1, ok: true, command: 'send',
        receipt: { conversation_id: 'conversation-1', user_message_id: 'event-1', turn_id: 'turn-1',
          run_id: 'run-1', execution_id: 'execution-1', agent_id: 'default', accepted_at: 100 },
      };
    });
    const call = ['send', '把第二页改短', '--project', 'project-1'];
    const environments: readonly (readonly [Readonly<Record<string, string>>, readonly string[]])[] = [
      [{}, []],
      [{ CLAUDECODE: '1' }, []],
      [{ CODEX_THREAD_ID: 'thread-1' }, []],
      // Codex 由 Claude Code 启动时两个标记都在，分不清是谁在调用。
      [{ CLAUDECODE: '1', CODEX_THREAD_ID: 'thread-1' }, []],
      [{ CLAUDECODE: '1' }, ['--executor', '夜间整理脚本']],
    ];
    for (const [environment, extra] of environments) {
      const result = await runCliProcess([...call, ...extra], bridge.connectionFile, environment);
      expect(result.exitCode, result.stderr).toBe(0);
    }
    expect(bridge.receivedCommands.map(command => (
      command.command === 'send' ? command.executor_name : 'unexpected'
    ))).toEqual([undefined, 'Claude Code', 'Codex', undefined, '夜间整理脚本']);
  });

  it('真实子进程用 status 快照的 fence 精确恢复原 run', async () => {
    const bridge = await createScriptedBridge(request => {
      if (request.command === 'status') {
        return {
          schema_version: 1,
          ok: true,
          command: 'status',
          conversation_id: request.conversation_id,
          run: {
            conversation_id: request.conversation_id,
            run_id: 'run-paused',
            turn_id: 'turn-original',
            execution_id: 'execution-paused',
            agent_id: 'slides_agent',
            status: 'paused',
            started_at: 10,
            updated_at: 42,
            pause: { settled: true, reason: 'user_pause' },
            command_approvals: [], result_available: false,
          },
        };
      }
      if (request.command !== 'resume') throw new Error('expected resume command');
      expect(request).toMatchObject({
        conversation_id: 'conversation-1',
        expected_run_id: 'run-paused',
        expected_execution_id: 'execution-paused',
        expected_updated_at: 42,
      });
      return {
        schema_version: 1,
        ok: true,
        command: 'resume',
        receipt: {
          conversation_id: 'conversation-1',
          turn_id: 'turn-original',
          run_id: 'run-paused',
          execution_id: 'execution-resumed',
          agent_id: 'slides_agent',
          accepted_at: 50,
        },
      };
    });
    const result = await runCliProcess([
      'resume', 'conversation-1', '--run', 'run-paused',
    ], bridge.connectionFile);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toMatchObject({
      command: 'resume',
      receipt: { run_id: 'run-paused', execution_id: 'execution-resumed' },
    });
    expect(bridge.receivedCommands.map(command => command.command)).toEqual(['status', 'resume']);
    expect(JSON.stringify(bridge.receivedCommands)).not.toContain('user_input');
  });

  it('messages 默认查询发送不带 cursor 的 tail 窗口', async () => {
    const bridge = await createScriptedBridge(request => {
      if (request.command !== 'messages') throw new Error('expected messages command');
      return {
        schema_version: 1,
        ok: true,
        command: 'messages',
        conversation_id: request.conversation_id,
        status: 'ready',
        messages: [],
        has_more_before: false,
        has_more_after: false,
        revision: 0,
      };
    });
    const result = await runCliProcess([
      'messages', 'conversation-1',
    ], bridge.connectionFile);

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: true,
      command: 'messages',
      status: 'ready',
    });
    expect(bridge.receivedCommands).toEqual([{
      schema_version: 1,
      command: 'messages',
      conversation_id: 'conversation-1',
      limit: 80,
      window: 'tail',
    }]);
  });

  it('status --watch 输出状态变化 JSONL，并在完成态退出', async () => {
    let statusCalls = 0;
    const bridge = await createScriptedBridge(request => {
      if (request.command !== 'status') throw new Error('expected status command');
      statusCalls += 1;
      return {
        schema_version: 1,
        ok: true,
        command: 'status',
        conversation_id: request.conversation_id,
        run: {
          conversation_id: request.conversation_id,
          run_id: 'run-1',
          turn_id: 'turn-1',
          execution_id: 'execution-1',
          agent_id: 'plugin_agent_fixture',
          status: statusCalls === 1 ? 'running' : 'completed',
          started_at: 1,
          updated_at: statusCalls,
          terminal_at: statusCalls === 1 ? undefined : 2,
          command_approvals: [], result_available: statusCalls > 1,
        },
      };
    });
    const result = await runCliProcess([
      'status', 'conversation-1', '--watch', '--interval', '1', '--timeout', '1000',
    ], bridge.connectionFile);

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    const frames = result.stdout.trim().split('\n').map(line => JSON.parse(line));
    expect(frames.map(frame => frame.snapshot.status)).toEqual(['running', 'completed']);
    expect(statusCalls).toBe(2);
  });

  it('Host 业务冲突只写 stderr，并映射稳定 conflict exit code', async () => {
    const bridge = await createScriptedBridge(request => ({
      schema_version: 1,
      ok: false,
      command: request.command,
      error: {
        code: 'conversation_busy',
        message: 'Conversation already has an active run',
        retryable: true,
      },
    }));
    const result = await runCliProcess([
      'send', '继续生成', '--conversation', 'conversation-1',
      '--project', 'project-1',
    ], bridge.connectionFile);

    expect(result.exitCode).toBe(6);
    expect(result.stdout).toBe('');
    expect(JSON.parse(result.stderr)).toMatchObject({
      command: 'send',
      error: { code: 'conversation_busy', retryable: true },
    });
  });

  it('audit 通过真实子进程读取安全执行摘要', async () => {
    const bridge = await createScriptedBridge(request => {
      if (request.command !== 'audit') throw new Error('expected audit command');
      return {
        schema_version: 1,
        ok: true,
        command: 'audit',
        conversation_id: request.conversation_id,
        requested_run_id: request.run_id,
        generated_at: 300,
        completeness: {
          run_registry: 'complete',
          event_store: 'complete',
          telemetry: 'best_effort',
          telemetry_retention_days: 7,
        },
        source_window: { telemetry_events: 0, event_facts: 0 },
        runs: [],
        llm: {
          calls: 0,
          duration_ms: 0,
          provider_actual_calls: 0,
          estimate_calls: 0,
          missing_usage_calls: 0,
          actual_tokens: { input_tokens: 0, output_tokens: 0 },
          by_model: [],
        },
        tools: { calls: 0, failed_calls: 0, duration_ms: 0, by_tool: [] },
        llm_responses: { coverage: 'best_effort', retention_days: 7,
          capture_limits: { attempts_per_run_execution: 64, bytes_per_run_execution: 1048576 },
          missing_or_dropped_attempts: 'unknown', execution_attribution: 'unavailable',
          by_run: [{ run_id: 'child-1', parent_run_id: 'run-1', evidence: 'observed',
            observed_attempts: 1, observed_failures: 1, attempts: [{
              event_id: 'event-failure', envelope_id: 'audit-failure', emitted_at: 200,
              attempt_id: 'attempt-child', trace_id: 'trace-child', model_id: 'model-a',
              outcome: 'failed', failure: { kind: 'transport', code: 'provider_transport_error', retryable: true },
            }] }] },
        workspace_documents: { observations: 0, observations_with_errors: 0,
          observations_with_warnings: 0, visible: { error: 0, warning: 0, info: 0 },
          truncated_count: 0, by_observation: [] },
        tool_pairing: {
          complete: true,
          paired: 0,
          decision_missing: 0,
          terminal_missing: 0,
          duplicate_terminal: 0,
          name_mismatches: 0,
          records: [],
        },
        commands: {
          executions: 0,
          terminal_observations: 0,
          nonzero_exit_executions: 0,
          runtime_failure_executions: 0,
          by_execution: [],
        },
        context_compaction: {
          observations: 2,
          attempts: 1,
          completed: 1,
          failed: 0,
          insufficient: 1,
          aborted: 0,
          skipped: 0,
          duration_ms: 80,
          provider_actual_calls: 1,
          estimate_calls: 0,
          missing_usage_calls: 0,
          actual_tokens: { input_tokens: 60, output_tokens: 8 },
          by_run: [{
            run_id: 'run-1',
            observations: 2,
            attempts: 1,
            completed: 1,
            failed: 0,
            insufficient: 1,
            aborted: 0,
            skipped: 0,
            duration_ms: 80,
            max_compactions_per_run: 12,
            provider_actual_calls: 1,
            estimate_calls: 0,
            missing_usage_calls: 0,
            actual_tokens: { input_tokens: 60, output_tokens: 8 },
            events: [{
              emitted_at: 200,
              model_id: 'model-a',
              compaction_index: 1,
              max_compactions_per_run: 12,
              generation_attempted: true,
              trigger_ratio: 0.8,
              target_ratio: 0.5,
              before_tokens: 100,
              input_budget_tokens: 120,
              compaction_input_tokens: 60,
              after_tokens: 50,
              replaced_message_count: 8,
              replaced_tool_group_count: 2,
              kept_tool_group_count: 2,
              summary_output_tokens: 8,
              duration_ms: 80,
              outcome: 'completed',
              forced_phase_recovery: false,
            }, {
              emitted_at: 210,
              model_id: 'model-a',
              compaction_index: 2,
              max_compactions_per_run: 12,
              generation_attempted: false,
              trigger_ratio: 0.8,
              target_ratio: 0.5,
              before_tokens: 121,
              input_budget_tokens: 120,
              replaced_message_count: 0,
              replaced_tool_group_count: 0,
              kept_tool_group_count: 2,
              duration_ms: 0,
              outcome: 'insufficient',
              forced_phase_recovery: false,
              failure_reason: 'CONTEXT_COMPACTION_NO_REPLACEABLE_RANGE',
            }],
          }],
        },
        run_lifecycle: { by_run: [] },
      };
    });
    const result = await runCliProcess([
      'audit', 'conversation-1', '--run', 'run-1',
    ], bridge.connectionFile);

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toMatchObject({
      command: 'audit',
      requested_run_id: 'run-1',
      completeness: { telemetry: 'best_effort' },
      llm_responses: {
        coverage: 'best_effort', missing_or_dropped_attempts: 'unknown',
        execution_attribution: 'unavailable',
        by_run: [{ run_id: 'child-1', parent_run_id: 'run-1', attempts: [{
          attempt_id: 'attempt-child', outcome: 'failed',
          failure: { kind: 'transport', code: 'provider_transport_error', retryable: true },
        }] }],
      },
      context_compaction: {
        observations: 2,
        attempts: 1,
        missing_usage_calls: 0,
        by_run: [{
          events: [
            { generation_attempted: true },
            { generation_attempted: false },
          ],
        }],
      },
    });
    expect(bridge.receivedCommands).toMatchObject([{
      command: 'audit',
      conversation_id: 'conversation-1',
      run_id: 'run-1',
    }]);
  });

  it('App 未运行时不打印诊断噪声，只返回 app_not_running 合同', async () => {
    const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'linnya-cli-missing-app-'));
    try {
      const result = await runCliProcess(['list'], path.join(temporaryRoot, 'missing.json'));
      expect(result.exitCode).toBe(3);
      expect(result.stdout).toBe('');
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: { code: 'app_not_running', retryable: true },
      });
    } finally {
      await fs.rm(temporaryRoot, { recursive: true, force: true });
    }
  });
});

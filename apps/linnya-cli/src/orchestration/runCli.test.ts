import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CONVERSATION_CONTROL_PROTOCOL_VERSION } from '@app/schemas';
import type {
  ConversationControlClient,
  ConversationControlConnectionPort,
} from '../definitions/cli';
import { runCli } from './runCli';

function createIo() {
  let stdout = '';
  let stderr = '';
  return {
    io: {
      write: (text: string) => {
        stdout += text;
      },
      writeError: (text: string) => {
        stderr += text;
      },
    },
    stdout: () => stdout,
    stderr: () => stderr,
  };
}

function createClient(execute: ConversationControlClient['execute']): ConversationControlClient {
  return {
    descriptor: {
      protocol_version: CONVERSATION_CONTROL_PROTOCOL_VERSION,
      app_instance_id: 'app-1',
      pid: 42,
      host: '127.0.0.1',
      port: 43123,
      session_token: 'a'.repeat(64),
      created_at: 1,
      updated_at: 1,
    },
    handshake: {
      schema_version: 1,
      protocol_version: CONVERSATION_CONTROL_PROTOCOL_VERSION,
      app_instance_id: 'app-1',
      app_version: '0.0.38',
      instance: { kind: 'source', source_root: '/example/linnya', branch: 'main', audit_level: 'off' },
      capabilities: [
        'send',
        'models',
        'projects',
        'list',
        'messages',
        'status',
        'resume',
        'respond',
        'stop',
        'result',
        'tools',
      ],
      limits: {
        max_request_bytes: 1024 * 1024,
        max_message_chars: 200_000,
        max_page_size: 200,
        min_watch_interval_ms: 1,
        max_watch_timeout_ms: 10_000,
      },
    },
    execute,
  };
}

function connect(client: ConversationControlClient): ConversationControlConnectionPort {
  return { connect: async () => client };
}

describe('runCli', () => {
  it('runtime start 不连接现有 App，并在 Backend ready 后保持 launcher 生命周期', async () => {
    const output = createIo();
    const connection = { connect: vi.fn() };
    const runtimeLauncher = {
      run: vi.fn(async input => {
        input.onReady({
          pid: 321,
          applicationVersion: '0.0.38',
          apiPort: 43123,
          databaseReady: true,
        });
      }),
    };
    await expect(runCli(['runtime', 'start'], {
      connection,
      runtimeLauncher,
      io: output.io,
    })).resolves.toBe(0);
    expect(connection.connect).not.toHaveBeenCalled();
    expect(runtimeLauncher.run).toHaveBeenCalledWith(expect.objectContaining({
      apiPort: 0,
      qdrantPort: 0,
    }));
    expect(JSON.parse(output.stdout())).toMatchObject({
      command: 'runtime',
      state: 'ready',
      runtime: { pid: 321, api_port: 43123, database_ready: true },
    });
    expect(output.stderr()).toBe('');
  });
  it.each(['warning', 'error'] as const)(
    '工具调用从文件读取参数、保留 %s 诊断并裁剪回显',
    async severity => {
      const directory = await mkdtemp(join(tmpdir(), 'linnya-cli-args-'));
      const argsFile = join(directory, 'args.json');
      await writeFile(
        argsFile,
        JSON.stringify({ locator: 'workspace:/notes.md', content: '大段源码'.repeat(10000) })
      );
      let statusCalls = 0;
      const execute: ConversationControlClient['execute'] = async request => {
        if (request.command === 'tools') {
          expect(request).toMatchObject({ args: { content: '大段源码'.repeat(10000) } });
          return {
            schema_version: 1,
            ok: true,
            command: 'tools',
            action: 'call',
            tool_name: 'read_file',
            conversation_reused: false,
            receipt: {
              conversation_id: 'conversation-1',
              user_message_id: 'message-1',
              turn_id: 'turn-1',
              run_id: 'run-1',
              execution_id: 'execution-1',
              agent_id: 'default',
              accepted_at: 1,
            },
          };
        }
        if (request.command === 'status') {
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
              agent_id: 'default',
              status: statusCalls === 1 ? 'running' : 'completed',
              started_at: 1,
              updated_at: statusCalls === 1 ? 2 : 3,
              terminal_at: statusCalls === 1 ? undefined : 3,
              command_approvals: [], result_available: false,
            },
          };
        }
        if (request.command === 'messages') {
          return {
            schema_version: 1,
            ok: true,
            command: 'messages',
            status: 'ready',
            conversation_id: request.conversation_id,
            messages: [
              {
                message_id: 'tool-message-1',
                conversation_id: request.conversation_id,
                turn_id: 'turn-1',
                sort_seq: 2,
                timestamp: 3,
                content: 'file contents',
                merge_key: 'tool:run-1:call-1',
                presentation: null,
                run_id: 'run-1',
                role: 'assistant',
                message_type: 'tool_calls',
                payload: {
                  tool_call_id: 'call-1',
                  tool_name: 'read_file',
                  status: 'success',
                  phase: 'complete',
                  args: { content: '大段源码'.repeat(10000) },
                  data: { diagnostics: [{ severity, code: 'document_build' }] },
                  started_at: 2,
                  completed_at: 3,
                },
              },
            ],
            has_more_before: false,
            has_more_after: false,
            revision: 2,
          };
        }
        throw new Error(`unexpected command ${request.command}`);
      };
      const output = createIo();
      await expect(
        runCli(
          [
            'tools',
            'call',
            'read_file',
            '--conversation',
            'conversation-1',
            '--args-file',
            argsFile,
            '--omit-args',
            '--interval',
            '1',
            '--timeout',
            '1000',
          ],
          {
            connection: connect(createClient(execute)),
            io: output.io,
            now: () => 10,
            sleep: async () => undefined,
          }
        )
      ).resolves.toBe(severity === 'error' ? 8 : 0);
      await rm(directory, { recursive: true });
      const text = severity === 'error' ? output.stderr() : output.stdout();
      expect(text).not.toContain('大段源码');
      expect(JSON.parse(text)).toMatchObject({
        ok: severity !== 'error',
        conversation_id: 'conversation-1',
        run_id: 'run-1',
        tool: { payload: { tool_name: 'read_file', status: 'success' } },
      });
      expect(severity === 'error' ? output.stdout() : output.stderr()).toBe('');
    }
  );

  it.each(['success', 'error'] as const)(
    'tools call plugin_cli 使用 --input-file 时，发给 Host 保留全文，%s 回显只给文件名和字节数',
    async status => {
      const directory = await mkdtemp(join(tmpdir(), 'linnya-cli-input-file-'));
      const inputFile = join(directory, 'batch.json');
      const secretBody = `[{"op":"add","text":"整份画布操作批次_${'甲'.repeat(200)}"}]`;
      await writeFile(inputFile, secretBody, 'utf8');

      const storedToolArgs = {
        plugin_id: 'canvas',
        argv: ['apply', 'workspace:/a.canvas', '--ops-file', 'conversation:/inputs/batch.json'],
        input_files: [{ name: 'batch.json', text: secretBody }],
      };

      const createExecute = (): ConversationControlClient['execute'] => async request => {
        if (request.command === 'tools') {
          expect(request).toMatchObject({
            action: 'call',
            tool_name: 'plugin_cli',
            args: storedToolArgs,
          });
          return {
            schema_version: 1,
            ok: true,
            command: 'tools',
            action: 'call',
            tool_name: 'plugin_cli',
            conversation_reused: false,
            receipt: {
              conversation_id: 'conversation-1',
              user_message_id: 'message-1',
              turn_id: 'turn-1',
              run_id: 'run-1',
              execution_id: 'execution-1',
              agent_id: 'default',
              accepted_at: 1,
            },
          };
        }
        if (request.command === 'status') {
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
              agent_id: 'default',
              status: 'completed',
              started_at: 1,
              updated_at: 2,
              terminal_at: 2,
              command_approvals: [],
              result_available: false,
            },
          };
        }
        if (request.command === 'messages') {
          return {
            schema_version: 1,
            ok: true,
            command: 'messages',
            status: 'ready',
            conversation_id: request.conversation_id,
            messages: [
              {
                message_id: 'tool-message-1',
                conversation_id: request.conversation_id,
                turn_id: 'turn-1',
                sort_seq: 2,
                timestamp: 3,
                content: status === 'success' ? 'command result' : 'failed with details',
                merge_key: 'tool:run-1:call-1',
                presentation: null,
                run_id: 'run-1',
                role: 'assistant',
                message_type: 'tool_calls',
                payload: {
                  tool_call_id: 'call-1',
                  tool_name: 'plugin_cli',
                  status,
                  phase: 'complete',
                  args: storedToolArgs,
                  data: {
                    exit_code: status === 'success' ? 0 : 1,
                    argv: storedToolArgs.argv,
                    stdout: status === 'success' ? 'command result\n' : '',
                  },
                  started_at: 2,
                  completed_at: 3,
                },
              },
            ],
            has_more_before: false,
            has_more_after: false,
            revision: 2,
          };
        }
        throw new Error(`unexpected command ${request.command}`);
      };

      try {
        const output = createIo();
        await expect(runCli([
          'tools', 'call', 'plugin_cli',
          '--conversation', 'conversation-1',
          '--args-json', JSON.stringify({
            plugin_id: 'canvas',
            argv: ['apply', 'workspace:/a.canvas', '--ops-file', 'conversation:/inputs/batch.json'],
          }),
          '--input-file', inputFile,
          '--interval', '1',
          '--timeout', '1000',
        ], {
          connection: connect(createClient(createExecute())),
          io: output.io,
          now: () => 10,
          sleep: async () => undefined,
        })).resolves.toBe(status === 'success' ? 0 : 8);

        const printed = status === 'success' ? output.stdout() : output.stderr();
        expect(printed).not.toContain('整份画布操作批次_');
        expect(JSON.parse(printed)).toMatchObject({
          ok: status === 'success',
          tool: {
            payload: {
              tool_name: 'plugin_cli',
              args: {
                plugin_id: 'canvas',
                argv: ['apply', 'workspace:/a.canvas', '--ops-file', 'conversation:/inputs/batch.json'],
                input_files: [{ name: 'batch.json', bytes: Buffer.byteLength(secretBody, 'utf8') }],
              },
            },
          },
        });
        // 确认没有就地改写持久消息里的入参对象。
        expect(storedToolArgs.input_files[0]?.text).toBe(secretBody);

        // --omit-args 照旧完全省略 args。
        const omittedOutput = createIo();
        await expect(runCli([
          'tools', 'call', 'plugin_cli',
          '--conversation', 'conversation-1',
          '--args-json', JSON.stringify({
            plugin_id: 'canvas',
            argv: ['apply', 'workspace:/a.canvas', '--ops-file', 'conversation:/inputs/batch.json'],
          }),
          '--input-file', inputFile,
          '--omit-args',
          '--interval', '1',
          '--timeout', '1000',
        ], {
          connection: connect(createClient(createExecute())),
          io: omittedOutput.io,
          now: () => 10,
          sleep: async () => undefined,
        })).resolves.toBe(status === 'success' ? 0 : 8);
        const omittedPrinted = status === 'success' ? omittedOutput.stdout() : omittedOutput.stderr();
        expect(omittedPrinted).not.toContain('整份画布操作批次_');
        const omitted = JSON.parse(omittedPrinted).tool;
        expect(omitted.payload).not.toHaveProperty('args');
        expect(omitted.payload.data).not.toHaveProperty('argv');
        expect(omittedPrinted).not.toContain('workspace:/a.canvas');
        expect(JSON.parse(printed).tool.payload.data.argv).toEqual(storedToolArgs.argv);
        if (status === 'success') {
          expect(omitted.payload.data.stdout).toBe('command result\n');
          expect(omitted).not.toHaveProperty('content');
        } else {
          expect(omitted.content).toBe('failed with details');
        }
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  );

  it('tools call --help 离线说明全部参数及默认值', async () => {
    const output = createIo();
    const connection: ConversationControlConnectionPort = { connect: vi.fn() };
    await expect(runCli(['tools', 'call', '--help'], { connection, io: output.io })).resolves.toBe(0);
    expect(connection.connect).not.toHaveBeenCalled();
    const help = output.stdout();
    for (const expected of [
      'tools call options:',
      '--conversation ID',
      '--project ID',
      '--new-session',
      '--args-json JSON',
      '--args-file PATH',
      '--input-file PATH',
      '--omit-args',
      '--interval MS',
      'default 250',
      '--timeout MS',
      'default 60000',
      '--executor NAME',
    ]) {
      expect(help).toContain(expected);
    }
    expect(output.stderr()).toBe('');
  });

  it('models 输出可复制到 send 参数的模型配置 ID', async () => {
    const execute: ConversationControlClient['execute'] = async request => {
      if (request.command !== 'models') throw new Error('unexpected command');
      return {
        schema_version: 1,
        ok: true,
        command: 'models',
        chat: [
          {
            model_config_id: 'model-config-1',
            model_name: 'gpt-5.6-sol',
            display_name: 'GPT-5.6 Sol',
            catalog_source: 'account',
            available: true,
            input_support: { user_image: true, tool_result_image: true },
          },
        ],
        image_generation: [],
      };
    };
    const output = createIo();
    await expect(
      runCli(['models'], {
        connection: connect(createClient(execute)),
        io: output.io,
      })
    ).resolves.toBe(0);
    expect(JSON.parse(output.stdout())).toMatchObject({
      command: 'models',
      chat: [{ model_config_id: 'model-config-1', available: true }],
    });
    expect(output.stderr()).toBe('');
  });

  it('单次命令只向 stdout 写一个稳定 JSON 结果', async () => {
    const execute: ConversationControlClient['execute'] = async request => {
      if (request.command !== 'list') throw new Error('unexpected command');
      return {
        schema_version: 1,
        ok: true,
        command: 'list',
        conversations: [],
        has_more: false,
      };
    };
    const output = createIo();
    await expect(
      runCli(['list'], {
        connection: connect(createClient(execute)),
        io: output.io,
      })
    ).resolves.toBe(0);
    expect(JSON.parse(output.stdout())).toMatchObject({ command: 'list', ok: true });
    expect(output.stderr()).toBe('');
  });

  it('resume 从 exact status 读取 fence，并只调用正式 resume 命令', async () => {
    const observedCommands: string[] = [];
    const execute: ConversationControlClient['execute'] = async request => {
      observedCommands.push(request.command);
      if (request.command === 'status') {
        expect(request.expected_run_id).toBe('run-1');
        return {
          schema_version: 1,
          ok: true,
          command: 'status',
          conversation_id: request.conversation_id,
          run: {
            conversation_id: request.conversation_id,
            run_id: 'run-1',
            turn_id: 'turn-1',
            execution_id: 'execution-paused',
            agent_id: 'plugin_agent_fixture',
            status: 'paused',
            started_at: 10,
            updated_at: 42,
            pause: { settled: true, reason: 'user_pause' },
            command_approvals: [], result_available: false,
          },
        };
      }
      if (request.command === 'resume') {
        expect(request).toEqual({
          schema_version: 1,
          command: 'resume',
          conversation_id: 'conversation-1',
          expected_run_id: 'run-1',
          expected_execution_id: 'execution-paused',
          expected_updated_at: 42,
        });
        return {
          schema_version: 1,
          ok: true,
          command: 'resume',
          receipt: {
            conversation_id: 'conversation-1',
            turn_id: 'turn-1',
            run_id: 'run-1',
            execution_id: 'execution-resumed',
            agent_id: 'plugin_agent_fixture',
            accepted_at: 50,
          },
        };
      }
      throw new Error(`unexpected command ${request.command}`);
    };
    const output = createIo();
    await expect(runCli([
      'resume', 'conversation-1', '--run', 'run-1', '--timeout', '5000',
    ], {
      connection: connect(createClient(execute)),
      io: output.io,
    })).resolves.toBe(0);
    expect(observedCommands).toEqual(['status', 'resume']);
    expect(JSON.parse(output.stdout())).toMatchObject({
      command: 'resume',
      receipt: { run_id: 'run-1', execution_id: 'execution-resumed' },
    });
    expect(output.stdout()).not.toContain('user_message_id');
    expect(output.stdout()).not.toContain('interaction_id');
    expect(output.stderr()).toBe('');
  });

  it('watch 只在状态变化时写 JSONL，并在 awaiting_user 返回控制权', async () => {
    let callCount = 0;
    const execute: ConversationControlClient['execute'] = async request => {
      if (request.command !== 'status') throw new Error('unexpected command');
      callCount += 1;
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
          status: callCount < 3 ? 'running' : 'awaiting_user',
          started_at: 1,
          updated_at: callCount < 3 ? 2 : 3,
          pending_interaction:
            callCount < 3
              ? undefined
              : {
                  interaction_id: 'interaction-1',
                  tool_name: 'ask',
                },
          command_approvals: [], result_available: false,
        },
      };
    };
    const output = createIo();
    const sleep = vi.fn(async () => undefined);
    await expect(
      runCli(['status', 'conversation-1', '--watch', '--interval', '1', '--timeout', '1000'], {
        connection: connect(createClient(execute)),
        io: output.io,
        now: () => 10,
        sleep,
      })
    ).resolves.toBe(0);
    const frames = output
      .stdout()
      .trim()
      .split('\n')
      .map(line => JSON.parse(line));
    expect(frames).toHaveLength(2);
    expect(frames.map(frame => frame.snapshot.status)).toEqual(['running', 'awaiting_user']);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('watch 等待暂停收口后退出，不发送继续或新消息', async () => {
    let callCount = 0;
    const execute: ConversationControlClient['execute'] = async request => {
      if (request.command !== 'status') throw new Error('watch must only observe');
      callCount += 1;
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
          agent_id: 'default',
          status: 'paused',
          pause: { settled: callCount > 1, reason: 'user_pause' },
          started_at: 1,
          updated_at: callCount,
          command_approvals: [], result_available: false,
        },
      };
    };
    const output = createIo();
    const sleep = vi.fn(async () => undefined);
    await expect(
      runCli(['status', 'conversation-1', '--watch', '--interval', '1', '--timeout', '1000'], {
        connection: connect(createClient(execute)),
        io: output.io,
        now: () => 10,
        sleep,
      })
    ).resolves.toBe(0);
    expect(callCount).toBe(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(output.stderr()).toBe('');
    const frames = output
      .stdout()
      .trim()
      .split('\n')
      .map(line => JSON.parse(line));
    expect(frames).toMatchObject([
      { snapshot: { status: 'paused', pause: { settled: false } } },
      { snapshot: { status: 'paused', pause: { settled: true } } },
    ]);
  });

  it('参数错误不连接 App，并以稳定错误 JSON 和 usage exit code 退出', async () => {
    const output = createIo();
    const connection: ConversationControlConnectionPort = { connect: vi.fn() };
    await expect(
      runCli(['pause', 'conversation-1'], {
        connection,
        io: output.io,
      })
    ).resolves.toBe(2);
    expect(connection.connect).not.toHaveBeenCalled();
    expect(JSON.parse(output.stderr())).toMatchObject({
      ok: false,
      error: { code: 'invalid_request' },
    });
  });

  it('help 离线说明 audit 的前提，不把它当作任何 App 都能执行的命令', async () => {
    const output = createIo();
    const connection: ConversationControlConnectionPort = { connect: vi.fn() };
    await expect(runCli(['--help'], { connection, io: output.io })).resolves.toBe(0);
    expect(connection.connect).not.toHaveBeenCalled();
    expect(output.stdout()).toContain('linnya audit <conversation-id>');
    expect(output.stdout()).toContain('linnya audit level [off|behavior|response|stream]');
  });

  it('doctor 对握手缺席的能力给出原因，已声明的能力不重复列出', async () => {
    const output = createIo();
    // 模拟不提供审计能力的 Host；默认 off 的源码 Host 必须仍声明审计能力。
    const client = createClient(async () => {
      throw new Error('doctor must not call the App');
    });
    await expect(runCli(['doctor'], { connection: connect(client), io: output.io })).resolves.toBe(0);
    expect(JSON.parse(output.stdout())).toMatchObject({
      ok: true,
      capabilities: expect.not.arrayContaining(['audit']),
      unavailable_capabilities: expect.arrayContaining([
        { capability: 'audit', reason: '生产环境不提供审计' },
      ]),
    });
    expect(JSON.parse(output.stdout())).toMatchObject({
      unavailable_capabilities: expect.not.arrayContaining([
        expect.objectContaining({ capability: 'send' }),
      ]),
    });
    expect(output.stderr()).toBe('');
  });
});

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { describeLinnyaCommandElsewhere, LINNYA_COMMANDS } from '@app/schemas/linnya-commands';
import { parseCliInvocation } from './parseCliInvocation';

describe('parseCliInvocation', () => {
  it('命令目录与实际解析一致：终端命令都认得，对话 Shell 里的命令给出去处', () => {
    for (const command of LINNYA_COMMANDS) {
      let message = '';
      try {
        parseCliInvocation([command.name]);
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      if (command.environment === 'agent_shell') {
        expect(message, command.name).toBe(describeLinnyaCommandElsewhere(command));
      } else {
        // 缺参数可以报用法错误，但不能是“未知命令”。
        expect(message, command.name).not.toContain('Unknown command');
      }
    }
    expect(() => parseCliInvocation(['no-such-command'])).toThrow('Unknown command: no-such-command');
  });

  it('两边共用的命令只取走终端自己的选项，其余参数原样交给 Host', () => {
    const forwarded = (args: readonly string[], executor?: string) => {
      const invocation = parseCliInvocation(args, undefined, executor);
      if (invocation.kind !== 'shared-command') throw new Error(`Expected a shared command, got ${invocation.kind}`);
      return invocation;
    };
    const create = forwarded(['schedules', 'create', '--name', '库存', '--project', 'p1', '--cron', '*/5 * * * *', '--entry', '同步.mjs',
      '--arg=--project', '--arg=华 东', '--timeout-seconds', '30', '--timeout=5000', '--pretty', '--executor', 'Demo'], 'Codex');
    expect(create).toMatchObject({ timeoutMs: 5000, intervalMs: 250, pretty: true, request: {
      tool_name: 'core_cli', project_id: 'p1', executor_name: 'Demo',
      args: { argv: ['schedules', 'create', '--name', '库存', '--cron', '*/5 * * * *', '--entry', '同步.mjs', '--arg=--project', '--arg=华 东', '--timeout-seconds', '30'] },
    } });
    expect(forwarded(['history', 'workspace:/a b.md', '--limit', '3', '--conversation', 'c1'], 'Codex').request)
      .toMatchObject({ conversation_id: 'c1', executor_name: 'Codex', args: { argv: ['history', 'workspace:/a b.md', '--limit', '3'] } });
    // “--”之后不再认选项。
    expect(forwarded(['schedules', 'show', '--project', 'p1', '--', '--pretty'])).toMatchObject({
      pretty: false, request: { args: { argv: ['schedules', 'show', '--', '--pretty'] } } });
  });

  it('共用命令的帮助不需要项目；缺项目、重复或缺值的选项在连接前拒绝', () => {
    for (const args of [['schedules'], ['schedules', 'help'], ['schedules', '--help'], ['schedules', 'create', '--name', 'x', '-h']]) {
      expect(parseCliInvocation(args)).toEqual({ kind: 'shared-command-help', command: 'schedules' });
    }
    expect(() => parseCliInvocation(['schedules', 'list'])).toThrow('linnya schedules needs --project <id> or --conversation <id>');
    expect(() => parseCliInvocation(['schedules', 'list', '--project'])).toThrow('requires a value');
    expect(() => parseCliInvocation(['schedules', 'list', '--project', 'a', '--project', 'b'])).toThrow('Duplicate');
    expect(() => parseCliInvocation(['schedules', 'list', '--conversation', 'c', '--new-session'])).toThrow('new_session');
    expect(() => parseCliInvocation(['schedules', 'list', '--project', 'p', '--timeout', 'soon'])).toThrow('positive integer');
  });

  it('审计切档和读取使用不同命令，非法档位、混用参数在连接前拒绝', () => {
    expect(parseCliInvocation(['audit', 'level'])).toMatchObject({ request: { command: 'audit_level' } });
    for (const level of ['off', 'behavior', 'response', 'stream']) {
      expect(parseCliInvocation(['audit', 'level', level])).toMatchObject({ request: { command: 'audit_level', level } });
    }
    expect(parseCliInvocation(['audit', 'conversation-1', '--run', 'run-1'])).toMatchObject({
      request: { command: 'audit', conversation_id: 'conversation-1', run_id: 'run-1' },
    });
    for (const args of [['level', 'invalid'], ['level', 'off', 'extra'], ['level', '--run', 'run-1']]) {
      expect(() => parseCliInvocation(['audit', ...args])).toThrow();
    }
  });
  it('项目动作要求明确身份，允许清空描述但不允许空名称或空更新', () => {
    expect(parseCliInvocation(['projects'])).toEqual(parseCliInvocation(['projects', 'list']));
    expect(parseCliInvocation(['projects', 'create', ' 研究 ', '--description', '保留原文空格 ']))
      .toMatchObject({ request: { action: 'create', input: { name: '研究', description: '保留原文空格 ' } } });
    expect(parseCliInvocation(['projects', 'get', 'project-1']))
      .toMatchObject({ request: { action: 'get', project_id: 'project-1' } });
    expect(parseCliInvocation(['projects', 'delete', 'project-1', '--yes']))
      .toMatchObject({ request: { action: 'delete', project_id: 'project-1', confirm: true } });
    for (const args of [ ['--description='], ['--description', ''] ]) {
      expect(parseCliInvocation(['projects', 'update', 'project-1', ...args]))
        .toMatchObject({ request: { action: 'update', updates: { description: '' } } });
    }
    for (const args of [
      ['get'], ['get', ' '], ['get', 'p', 'extra'], ['list', '--name', 'x'],
      ['create', ' '], ['create', 'name', '--project', 'p'], ['update', 'p'],
      ['update', 'p', '--name', ' ', '--description', 'keep'], ['delete', 'p'],
      ['delete', 'p', '--force'], ['delete', 'p', '--yes', 'extra'], ['get', 'p', '--yes'],
    ]) expect(() => parseCliInvocation(['projects', ...args])).toThrow();
  });
  it('显式研究范围只进入新版研究，不能变成任意 Host 工具请求', () => {
    const scope = JSON.stringify({ question: 'Explain the sample.', reader: 'General reader', task_type: 'fixed', materials: ['workspace:/source.md'] });
    const base = ['send', '只用原件，不超过一千字。', '--project', 'project-1'];
    expect(parseCliInvocation([...base, '--agent', 'research_v1', '--research-scope-json', scope])).toMatchObject({
      request: { command: 'send', message: '只用原件，不超过一千字。', research_scope: { task_type: 'fixed', materials: ['workspace:/source.md'] } },
    });
    expect(() => parseCliInvocation([...base, '--research-scope-json', scope])).toThrow();
    expect(() => parseCliInvocation([...base, '--agent', 'default', '--research-scope-json', scope])).toThrow();
    expect(() => parseCliInvocation([...base, '--agent', 'research_v1', '--research-scope-json', '{"task_type":"fixed","materials":[]}'])).toThrow();
    expect(() => parseCliInvocation([...base, '--agent', 'research_v1', '--host-tool-call-json', '{}'])).toThrow();
  });
  it('Shell 审批查询和回复必须显式绑定 run/request/choice，不使用普通 HITL', () => {
    const requestId = 'command_approval_11111111-1111-4111-8111-111111111111';
    expect(parseCliInvocation(['approvals', 'conversation-1', '--run', 'root-1'])).toMatchObject({
      kind: 'command', request: { command: 'command_approvals', action: 'list', run_id: 'root-1' },
    });
    expect(parseCliInvocation(['approval-reply', 'conversation-1', '--run', 'child-1',
      '--request', requestId, '--choice', 'allow_once'])).toMatchObject({
      kind: 'command', request: { command: 'command_approvals', action: 'reply',
        run_id: 'child-1', approval_request_id: requestId, choice: 'allow_once' },
    });
    // 理由只随拒绝提交；跟着“允许”时在本地就报用法错误，不发请求。
    expect(parseCliInvocation(['approval-reply', 'conversation-1', '--run', 'child-1',
      '--request', requestId, '--choice', 'deny', '--reason', 'use scratch/ instead'])).toMatchObject({
      request: { action: 'reply', choice: 'deny', deny_reason: 'use scratch/ instead' },
    });
    for (const args of [
      ['approval-reply', 'conversation-1', '--run', 'child-1', '--request', requestId,
        '--choice', 'allow_once', '--reason', 'looks fine'],
      ['approvals', 'conversation-1', '--run', 'root-1', '--reason', 'x'],
      ['approvals', 'conversation-1'],
      ['approval-reply', 'conversation-1', '--run', 'child-1', '--request', requestId],
      ['approval-reply', 'conversation-1', '--run', 'child-1', '--choice', 'allow_once'],
      ['approval-reply', 'conversation-1', '--run', 'child-1', '--request', requestId, '--approve'],
      ['approval-reply', 'conversation-1', '--run', 'child-1', '--request', requestId, '--choice', 'allow_all'],
    ]) expect(() => parseCliInvocation(args)).toThrow();
  });

  it('把 runtime start 解析为前台宿主启动参数并允许 OS 分配 API port', () => {
    expect(parseCliInvocation(['runtime', 'start', '--workspace', '/tmp/workspace'])).toEqual({
      kind: 'runtime-start',
      workspaceDirectory: '/tmp/workspace',
      apiPort: 0,
      qdrantPort: 0,
      allowExternalCommandApproval: false,
      pretty: false,
    });
    expect(parseCliInvocation(['runtime', 'start', '--allow-external-approval']))
      .toMatchObject({ allowExternalCommandApproval: true });
    expect(parseCliInvocation([
      'runtime', 'start', '--api-port', '43123', '--qdrant-port', '6433',
    ])).toMatchObject({ apiPort: 43123, qdrantPort: 6433 });
    expect(() => parseCliInvocation(['runtime', 'stop'])).toThrow('runtime start');
    expect(() => parseCliInvocation(['runtime', 'start', '--api-port', '65536'])).toThrow();
  });
  it('拒绝两种参数来源同时出现', () => {
    expect(() => parseCliInvocation(['tools', 'call', 'write_file', '--project', 'p',
      '--args-file', 'args.json', '--args-json', '{}'])).toThrow('mutually exclusive');
    expect(() => parseCliInvocation(['respond', 'c', '--interaction', 'i',
      '--submit-file', 'a.json', '--submit-json', '{}'])).toThrow('mutually exclusive');
  });
  it('每个内联 JSON 选项都能改为读文件，免受 PowerShell 去引号影响', () => {
    const files: Record<string, string> = {
      'scope.json': '{"question":"Q","reader":"R","task_type":"open","materials":[]}',
      'answer.json': '{"theme":"minimal"}',
      'args.json': '{"locator":"workspace:/notes.md"}',
      'broken.json': '{theme:',
    };
    const read = (filePath: string) => {
      const content = files[filePath];
      if (content === undefined) throw new Error('ENOENT');
      return content;
    };
    expect(parseCliInvocation(['send', 'hi', '--project', 'p', '--agent', 'research_v1',
      '--research-scope-file', 'scope.json'], read)).toMatchObject({
      request: { research_scope: { question: 'Q', task_type: 'open' } },
    });
    expect(parseCliInvocation(['respond', 'c', '--interaction', 'i', '--modify-file', 'answer.json'], read))
      .toMatchObject({ request: { response: { kind: 'modify', value: { theme: 'minimal' } } } });
    expect(parseCliInvocation(['tools', 'call', 'read_file', '--project', 'p', '--args-file', 'args.json'], read))
      .toMatchObject({ request: { args: { locator: 'workspace:/notes.md' } } });
    expect(() => parseCliInvocation(['respond', 'c', '--interaction', 'i', '--submit-file', 'missing.json'], read))
      .toThrow('--submit-file must name a readable UTF-8 JSON file');
    expect(() => parseCliInvocation(['respond', 'c', '--interaction', 'i', '--submit-file', 'broken.json'], read))
      .toThrow('--submit-file must contain valid JSON');
  });
  it('plugin_cli 的 --input-file 把本机文本放进 input_files，插件按 conversation:/inputs/<文件名> 读', () => {
    const files: Record<string, string> = {
      'work/batch.json': '[{"op":"add","text":"新卡"}]',
      'args.json': '{"plugin_id":"canvas","argv":["apply","workspace:/a.canvas","--ops-file","conversation:/inputs/batch.json"]}',
    };
    const read = (filePath: string) => {
      const content = files[filePath];
      if (content === undefined) throw new Error('ENOENT');
      return content;
    };
    expect(parseCliInvocation(['tools', 'call', 'plugin_cli', '--project', 'p',
      '--args-file', 'args.json', '--input-file', 'work/batch.json'], read)).toMatchObject({
      request: {
        args: {
          plugin_id: 'canvas',
          argv: ['apply', 'workspace:/a.canvas', '--ops-file', 'conversation:/inputs/batch.json'],
          input_files: [{ name: 'batch.json', text: '[{"op":"add","text":"新卡"}]' }],
        },
      },
    });
    expect(() => parseCliInvocation(['tools', 'call', 'write_file', '--project', 'p',
      '--args-json', '{}', '--input-file', 'work/batch.json'], read)).toThrow('--input-file only applies to tools call plugin_cli');
    expect(() => parseCliInvocation(['tools', 'call', 'plugin_cli', '--project', 'p',
      '--args-json', '{"plugin_id":"canvas","argv":[],"input_files":[]}', '--input-file', 'work/batch.json'], read))
      .toThrow('mutually exclusive');
    expect(() => parseCliInvocation(['tools', 'call', 'plugin_cli', '--project', 'p',
      '--args-json', '{"plugin_id":"canvas","argv":[]}', '--input-file', 'missing.json'], read))
      .toThrow('--input-file must name a readable UTF-8 text file');
  });
  // 相对路径按 CLI 进程的工作目录解析；读不到时要说出解析后的完整路径和工作目录，调用方才知道该改成什么。
  it('读不到本机文件时写出解析后的路径；相对路径另说明按哪个工作目录解析', () => {
    const missing = () => {
      throw new Error('ENOENT: no such file or directory');
    };
    const relative = () => parseCliInvocation(['tools', 'call', 'plugin_cli', '--project', 'p',
      '--args-json', '{"plugin_id":"base","argv":[]}', '--input-file', 'rows.csv'], missing);
    expect(relative).toThrow(path.resolve('rows.csv'));
    expect(relative).toThrow(`relative to the working directory ${process.cwd()}`);
    expect(relative).toThrow('pass an absolute path');
    expect(relative).toThrow('ENOENT');
    const absolute = () => parseCliInvocation(['tools', 'call', 'read_file', '--project', 'p',
      '--args-file', '/data/args.json'], missing);
    expect(absolute).toThrow('--args-file must name a readable UTF-8 JSON file; could not read /data/args.json: ENOENT');
  });
  it('只接受 CLI 工具目录，并要求调用绑定项目或会话', () => {
    expect(parseCliInvocation(['tools', 'list'])).toMatchObject({
      request: { command: 'tools', action: 'list' },
    });
    expect(parseCliInvocation(['tools', 'describe', 'edit_file'])).toMatchObject({
      request: { action: 'describe', tool_name: 'edit_file' },
    });
    expect(parseCliInvocation([
      'tools', 'call', 'write_file',
      '--project', 'project-1',
      '--args-json', '{"locator":"workspace:/notes.md","content":"# Notes"}',
    ])).toMatchObject({
      kind: 'tool-call',
      request: {
        action: 'call',
        tool_name: 'write_file',
        project_id: 'project-1',
        args: { locator: 'workspace:/notes.md', content: '# Notes' },
      },
    });
    expect(parseCliInvocation([
      'tools', 'call', 'list_files', '--project', 'project-1', '--new-session',
    ])).toMatchObject({ kind: 'tool-call', request: { project_id: 'project-1', new_session: true } });
    // 续用只在只给项目时有意义；指定会话再要新会话是矛盾的。
    expect(() => parseCliInvocation([
      'tools', 'call', 'list_files', '--conversation', 'conversation-1', '--new-session',
    ])).toThrow();
    expect(() => parseCliInvocation([
      'tools', 'call', 'shell', '--project', 'project-1',
    ])).toThrow();
    expect(() => parseCliInvocation([
      'tools', 'call', 'read_file', '--args-json', '{}',
    ])).toThrow('tool call requires conversation_id or project_id');
  });

  it('临时 Web 开关独立于调用；网页和续读沿用同一工具调用合同', () => {
    for (const [state, enabled] of [['on', true], ['off', false], ['status', undefined]] as const) {
      expect(parseCliInvocation(['tools', 'web', state])).toMatchObject({
        kind: 'command',
        request: { command: 'tools', action: 'web_access', ...(enabled === undefined ? {} : { enabled }) },
      });
    }
    for (const name of ['web_search', 'web_read', 'tool_output_read']) {
      expect(parseCliInvocation(['tools', 'call', name, '--conversation', 'conversation-1', '--args-json', '{}']))
        .toMatchObject({ kind: 'tool-call', request: { tool_name: name } });
    }
    expect(() => parseCliInvocation(['tools', 'web', 'enable'])).toThrow();
    expect(() => parseCliInvocation(['tools', 'web', 'on', '--project', 'project-1'])).toThrow();
  });

  it('把 models 投影成无参数的窄查询合同', () => {
    expect(parseCliInvocation(['models'])).toEqual({
      kind: 'command',
      request: { schema_version: 1, command: 'models' },
      pretty: false,
    });
    expect(() => parseCliInvocation(['models', 'gpt'])).toThrow(
      'models does not accept positional arguments',
    );
  });

  it('执行者名称：显式指定优先于自动识别，都没有就不带；只有发消息和工具调用接受，不合规的名称在连接前拒绝', () => {
    const send = ['send', '写一份周报', '--project', 'project-1'];
    const call = ['tools', 'call', 'write_file', '--project', 'project-1',
      '--args-json', '{"locator":"workspace:/a.md","content":"x"}'];
    const executorOf = (args: readonly string[], detected?: string) => {
      const invocation = parseCliInvocation(args, undefined, detected);
      if (invocation.kind !== 'command' && invocation.kind !== 'tool-call') throw new Error('expected a request');
      return 'executor_name' in invocation.request ? invocation.request.executor_name : undefined;
    };
    for (const args of [send, call]) {
      expect(executorOf(args)).toBeUndefined();
      expect(executorOf(args, 'Claude Code')).toBe('Claude Code');
      expect(executorOf([...args, '--executor', '小林的脚本'], 'Claude Code')).toBe('小林的脚本');
      // 名称会原样显示在界面上：超长、多行和不可见的方向控制字符都不收。
      for (const name of ['a'.repeat(41), '两\n行', 'Codex\u202E']) {
        expect(() => parseCliInvocation([...args, '--executor', name])).toThrow();
      }
    }
    expect(() => parseCliInvocation(['list', '--executor', 'Codex'])).toThrow();
    expect(executorOf(['list'], 'Codex')).toBeUndefined();
  });

  it('把新消息和产品级 Agent 选择投影成窄 send 合同', () => {
    expect(parseCliInvocation([
      'send',
      '生成一份简洁的三页产品介绍 PPT',
      '--agent',
      'plugin_agent_fixture',
      '--project',
      'project-1',
      '--image-model',
      'chatgpt-subscription-gpt-image-2',
      '--reasoning',
      'medium',
    ])).toMatchObject({
      kind: 'command',
      request: {
        command: 'send',
        message: '生成一份简洁的三页产品介绍 PPT',
        selected_agent_id: 'plugin_agent_fixture',
        project_id: 'project-1',
        image_generation_model_id: 'chatgpt-subscription-gpt-image-2',
        reasoning_effort: 'medium',
      },
    });
  });

  it('用同一个 send 命令向已有会话发送新消息', () => {
    expect(parseCliInvocation([
      'send',
      '把封面改成深色',
      '--project',
      'project-1',
      '--conversation',
      'conversation-1',
    ])).toMatchObject({
      request: {
        command: 'send',
        conversation_id: 'conversation-1',
        message: '把封面改成深色',
      },
    });
  });

  it('表达消息分页和被动 wait-user 响应，不暴露 resume token', () => {
    expect(parseCliInvocation([
      'messages',
      'conversation-1',
    ])).toMatchObject({
      request: { command: 'messages', window: 'tail', limit: 80 },
    });
    expect(parseCliInvocation([
      'messages',
      'conversation-1',
    ])).not.toHaveProperty('request.cursor');
    expect(parseCliInvocation([
      'messages',
      'conversation-1',
      '--before',
      '42',
      '--limit',
      '20',
    ])).toMatchObject({
      request: { command: 'messages', window: 'before', cursor: 42, limit: 20 },
    });
    expect(() => parseCliInvocation([
      'messages', 'conversation-1', '--run', 'run-1',
    ])).toThrow('Unknown option for this command: --run');
    expect(parseCliInvocation([
      'respond',
      'conversation-1',
      '--interaction',
      'interaction-1',
      '--submit-json',
      '{"theme":"minimal"}',
    ])).toMatchObject({
      request: {
        command: 'respond',
        expected_interaction_id: 'interaction-1',
        response: { kind: 'submit', value: { theme: 'minimal' } },
      },
    });
  });

  it('只有 status watch，没有主动 pause 命令或破坏 JSONL 的 pretty watch', () => {
    expect(parseCliInvocation([
      'status',
      'conversation-1',
      '--watch',
      '--interval',
      '500',
    ])).toMatchObject({ kind: 'status', watch: true, intervalMs: 500 });
    expect(() => parseCliInvocation(['pause', 'conversation-1'])).toThrow('Unknown command');
    expect(() => parseCliInvocation([
      'status', 'conversation-1', '--watch', '--pretty',
    ])).toThrow('--pretty cannot be combined');
  });

  it('resume 强制指定 exact run，不接受伪装成恢复的新消息', () => {
    expect(parseCliInvocation([
      'resume', 'conversation-1', '--run', 'run-1', '--timeout', '5000',
    ])).toEqual({
      kind: 'resume',
      conversationId: 'conversation-1',
      runId: 'run-1',
      timeoutMs: 5000,
      pretty: false,
    });
    expect(() => parseCliInvocation(['resume', 'conversation-1'])).toThrow(
      'resume requires --run',
    );
    expect(() => parseCliInvocation([
      'resume', 'conversation-1', '继续', '--run', 'run-1',
    ])).toThrow('requires exactly one conversation id');
  });
});

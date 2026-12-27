import { AGENT_SKILL_TARGETS, findAgentSkillTarget } from '@app/schemas/agent-skill';
import {
  asksForLinnyaCommandHelp,
  isSharedLinnyaCommand,
  isTerminalLinnyaCommand,
  type TerminalLinnyaCommandName,
} from '@app/schemas/linnya-commands';
import path from 'node:path';
import { ZodError } from 'zod';
import { ConversationControlSkillsRequestSchema } from '@app/schemas';
import {
  CONVERSATION_CONTROL_SCHEMA_VERSION,
  ConversationControlAuditRequestSchema,
  ConversationControlAuditLevelRequestSchema,
  ConversationControlCommandRequestSchema,
  ConversationControlCommandsRequestSchema,
  ConversationControlCommandApprovalsRequestSchema,
  ConversationControlListRequestSchema,
  ConversationControlModelsRequestSchema,
  ConversationControlProjectsRequestSchema,
  ConversationControlMessagesRequestSchema,
  ConversationControlRespondRequestSchema,
  ConversationControlResultRequestSchema,
  ConversationControlSendRequestSchema,
  ConversationControlStatusRequestSchema,
  ConversationControlStopRequestSchema,
  ConversationControlToolNameSchema,
  ConversationControlToolsCallRequestSchema,
  ConversationControlToolsDescribeRequestSchema,
  ConversationControlToolsListRequestSchema,
  ConversationControlWebToolAccessRequestSchema,
} from '@app/schemas';
import { LinnyaCliError, type LinnyaCliInvocation } from '../definitions/cli';
import { formatTerminalCommandForms, HOST_COMMAND_FORM } from './formatCliHelp';
import { readCliTextFile, readLocalTextFile, type ReadCliTextFile } from './readLocalTextFile';

type OptionValue = string | true;

interface ParsedTokens {
  readonly positionals: readonly string[];
  readonly options: ReadonlyMap<string, OptionValue>;
}

const BOOLEAN_OPTIONS = new Set([
  'help',
  'pretty',
  'watch',
  'approve',
  'skip',
  'omit-args',
  'new-session',
  'create',
  'yes',
  'allow-external-approval',
]);

function usageError(message: string): never {
  throw new LinnyaCliError('invalid_request', message);
}

function parseTokens(argv: readonly string[]): ParsedTokens {
  const positionals: string[] = [];
  const options = new Map<string, OptionValue>();
  let positionalOnly = false;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (positionalOnly || !token.startsWith('-') || token === '-') {
      positionals.push(token);
      continue;
    }
    if (token === '--') {
      positionalOnly = true;
      continue;
    }
    const normalized = token === '-h' ? '--help' : token;
    if (!normalized.startsWith('--')) usageError(`Unknown option: ${token}`);
    const raw = normalized.slice(2);
    const equals = raw.indexOf('=');
    const name = equals >= 0 ? raw.slice(0, equals) : raw;
    if (!name || options.has(name)) usageError(`Duplicate or empty option: ${token}`);

    if (equals >= 0) {
      const value = raw.slice(equals + 1);
      if (BOOLEAN_OPTIONS.has(name) || (value.length === 0 && name !== 'description')) {
        usageError(`Option --${name} does not accept this value`);
      }
      options.set(name, value);
      continue;
    }
    if (BOOLEAN_OPTIONS.has(name)) {
      options.set(name, true);
      continue;
    }
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('-')) {
      usageError(`Option --${name} requires a value`);
    }
    options.set(name, next);
    index += 1;
  }

  return { positionals, options };
}

function assertAllowedOptions(tokens: ParsedTokens, allowed: readonly string[]): void {
  const allowedSet = new Set(['help', 'pretty', ...allowed]);
  for (const name of tokens.options.keys()) {
    if (!allowedSet.has(name)) usageError(`Unknown option for this command: --${name}`);
  }
}

function readString(tokens: ParsedTokens, name: string): string | undefined {
  const value = tokens.options.get(name);
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function readBoolean(tokens: ParsedTokens, name: string): boolean {
  return tokens.options.get(name) === true;
}

function readPositiveInteger(
  tokens: ParsedTokens,
  name: string,
  fallback: number,
): number {
  const value = readString(tokens, name);
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    usageError(`Option --${name} must be a positive integer`);
  }
  return parsed;
}

function readPort(tokens: ParsedTokens, name: string, fallback: number, allowZero = false): number {
  const value = readString(tokens, name);
  if (value === undefined) return fallback;
  const parsed = Number(value);
  const minimum = allowZero ? 0 : 1;
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > 65_535) {
    usageError(`Option --${name} must be an integer between ${minimum} and 65535`);
  }
  return parsed;
}

function requireConversationId(tokens: ParsedTokens, command: string): string {
  const conversationId = tokens.positionals[0]?.trim();
  if (!conversationId || tokens.positionals.length !== 1) {
    usageError(`${command} requires exactly one conversation id`);
  }
  return conversationId;
}

function parseJsonOption(tokens: ParsedTokens, name: string): unknown {
  const value = readString(tokens, name);
  if (value === undefined) usageError(`Option --${name} requires JSON`);
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed;
  } catch {
    usageError(`Option --${name} must contain valid JSON`);
  }
}

type JsonInputName = 'args' | 'research-scope' | 'submit' | 'modify';

/**
 * `--<name>-json` 与 `--<name>-file` 二选一。Windows PowerShell 会去掉内联 JSON 参数里的双引号，
 * 文件写法在各 Shell 都能用。两者都没给时返回 `undefined`。
 */
function readJsonInput(tokens: ParsedTokens, name: JsonInputName, readTextFile: ReadCliTextFile): unknown {
  const inline = tokens.options.has(`${name}-json`);
  const file = readString(tokens, `${name}-file`);
  if (inline && file) usageError(`--${name}-file and --${name}-json are mutually exclusive`);
  if (inline) return parseJsonOption(tokens, `${name}-json`);
  if (!file) return undefined;
  const content = readLocalTextFile(file, `--${name}-file must name a readable UTF-8 JSON file`, readTextFile);
  try {
    const parsed: unknown = JSON.parse(content);
    return parsed;
  } catch {
    usageError(`--${name}-file must contain valid JSON`);
  }
}

function hasJsonInput(tokens: ParsedTokens, name: JsonInputName): boolean {
  return tokens.options.has(`${name}-json`) || tokens.options.has(`${name}-file`);
}

/** 工具在每个项目里都一样。外部 Agent 习惯每条命令都带 `--project`，查工具时收下它，结果不变。 */
const PROJECT_WITHOUT_EFFECT = ['project'];

/** 请 Host 执行时终端自己的选项：在哪个会话、报什么名字、等多久。工具调用和 `linnya` 命令共用。 */
const HOST_INVOCATION_OPTIONS = ['conversation', 'project', 'new-session', 'executor', 'interval', 'timeout'];

function readHostInvocation(tokens: ParsedTokens, detectedExecutor: string | undefined) {
  return {
    session: {
      conversation_id: readString(tokens, 'conversation'),
      project_id: readString(tokens, 'project'),
      ...(tokens.options.has('new-session') ? { new_session: true } : {}),
      executor_name: readString(tokens, 'executor') ?? detectedExecutor,
    },
    wait: {
      intervalMs: readPositiveInteger(tokens, 'interval', 250),
      timeoutMs: readPositiveInteger(tokens, 'timeout', 60_000),
      pretty: readBoolean(tokens, 'pretty'),
    },
  };
}

/**
 * 不是终端自己的命令，就交给 Host：两边共用的命令、插件命令，以及它认不出的名字。
 * 终端只取走自己的选项，其余的词原样转交；命令增加参数、装了新插件时终端都不用跟着改。
 */
function parseHostCommand(argv: readonly string[], detectedExecutor: string | undefined): LinnyaCliInvocation {
  const separator = argv.indexOf('--');
  const end = separator < 0 ? argv.length : separator;
  const own: string[] = [];
  const forwarded: string[] = [];
  for (let index = 0; index < end; index += 1) {
    const token = argv[index];
    const name = /^--([^=]+)/u.exec(token)?.[1] ?? '';
    if (![...HOST_INVOCATION_OPTIONS, 'pretty'].includes(name)) {
      forwarded.push(token);
      continue;
    }
    own.push(token);
    if (!token.includes('=') && !BOOLEAN_OPTIONS.has(name) && index + 1 < end) own.push(argv[index += 1]);
  }
  const { session, wait } = readHostInvocation(parseTokens(own), detectedExecutor);
  const [command = '', ...args] = forwarded;
  // 插件的帮助只有 App 知道；两边共用的命令，终端自己就能说明用法。
  if (isSharedLinnyaCommand(command) && asksForLinnyaCommandHelp(args)) return { kind: 'command-help', command };
  if (command === 'inbox' && args[0] === 'receive') {
    assertAllowedOptions(parseTokens(own), ['project', 'pretty']);
    if (args.length !== 1 || separator >= 0 || !session.project_id?.trim()) {
      usageError('Use linnya inbox receive --project <id> with JSON on stdin.');
    }
    return { kind: 'inbox-receive', projectId: session.project_id.trim(), pretty: wait.pretty };
  }
  return {
    kind: 'host-command',
    request: ConversationControlCommandsRequestSchema.parse({
      schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
      command: 'commands',
      argv: [...forwarded, ...argv.slice(end)],
      ...session,
    }),
    ...wait,
  };
}

function parseTerminalCommand(
  command: TerminalLinnyaCommandName,
  tokens: ParsedTokens,
  readTextFile: ReadCliTextFile,
  detectedExecutor: string | undefined,
): LinnyaCliInvocation {
  const pretty = readBoolean(tokens, 'pretty');
  switch (command) {
    case 'skills': {
      const [action, name, filePath = 'SKILL.md'] = tokens.positionals;
      assertAllowedOptions(tokens, action === 'write' ? ['from', 'create']
        : action === 'install' || action === 'update' ? ['from'] : action === 'edit' ? ['old', 'new'] : []);
      if (!action) usageError('skills requires list, read, validate, install, update, remove, write or edit');
      const from = readString(tokens, 'from');
      if (action === 'write') {
        if (!name || !from || tokens.positionals.length > 3) usageError('skills write requires a name and --from FILE');
        return { kind: 'skill-write', name, path: filePath, file: path.resolve(from),
          create: readBoolean(tokens, 'create'), pretty };
      }
      let request: unknown;
      if (action === 'list' && tokens.positionals.length === 1) request = { action };
      else if (action === 'validate' && name && tokens.positionals.length === 2) {
        request = { action, source_directory: path.resolve(name) };
      } else if ((action === 'install' || action === 'update') && name && from && tokens.positionals.length === 2) {
        request = { action, name, source_directory: path.resolve(from) };
      } else if ((action === 'remove' || action === 'uninstall') && name && tokens.positionals.length === 2) {
        request = { action: 'remove', name };
      } else if ((action === 'read' || action === 'delete_file') && name && tokens.positionals.length <= 3) {
        request = { action, name, path: filePath };
      } else if (action === 'edit' && name && tokens.positionals.length <= 3) {
        request = { action, name, path: filePath, old_string: readString(tokens, 'old'),
          new_string: tokens.options.get('new') };
      } else usageError(`Invalid arguments for skills ${action}`);
      return { kind: 'command', pretty, request: ConversationControlSkillsRequestSchema.parse({
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION, command: 'skills', request,
      }) };
    }
    case 'runtime': {
      assertAllowedOptions(tokens, ['workspace', 'api-port', 'qdrant-port', 'allow-external-approval']);
      if (tokens.positionals.length !== 1 || tokens.positionals[0] !== 'start') {
        usageError('runtime requires exactly: runtime start');
      }
      return {
        kind: 'runtime-start',
        workspaceDirectory: readString(tokens, 'workspace'),
        apiPort: readPort(tokens, 'api-port', 0, true),
        qdrantPort: readPort(tokens, 'qdrant-port', 0, true),
        allowExternalCommandApproval: readBoolean(tokens, 'allow-external-approval'),
        pretty,
      };
    }
    case 'doctor': {
      assertAllowedOptions(tokens, []);
      if (tokens.positionals.length > 0) usageError('doctor does not accept positional arguments');
      return { kind: 'doctor', pretty };
    }
    case 'agent-setup': {
      const [action, ...rest] = tokens.positionals;
      if (rest.length > 0) usageError('agent-setup accepts one action: skill or install');
      if (action === 'skill') {
        assertAllowedOptions(tokens, []);
        return { kind: 'agent-setup-skill' };
      }
      if (action !== 'install') usageError('agent-setup requires one of: skill, install');
      assertAllowedOptions(tokens, ['agent', 'scope']);
      const agents = AGENT_SKILL_TARGETS.map(candidate => candidate.id).join(', ');
      const target = findAgentSkillTarget(readString(tokens, 'agent') ?? '');
      // 其余 Agent 各有自己的技能或规则目录，由它们自己保存 skill 的输出。
      if (!target) usageError(`agent-setup install requires --agent with one of: ${agents}. Any other agent can save the output of: agent-setup skill`);
      const scope = readString(tokens, 'scope') ?? 'global';
      if (scope !== 'global' && scope !== 'project') usageError('--scope must be global or project');
      return { kind: 'agent-setup-install', target, scope, pretty };
    }
    case 'send': {
      assertAllowedOptions(tokens, [
        'conversation', 'project', 'agent', 'model', 'image-model', 'reasoning',
        'research-scope-json', 'research-scope-file', 'executor',
      ]);
      const message = tokens.positionals.join(' ').trim();
      const projectId = readString(tokens, 'project');
      // CLI 不跟随前端当前项目；要求显式身份，避免创建用户无法定位的无项目研究会话。
      if (!projectId) {
        usageError('send requires --project <id>; run linnya projects to select a project. Existing conversations must use their bound project.');
      }
      const request = ConversationControlSendRequestSchema.parse({
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        command: 'send',
        message,
        conversation_id: readString(tokens, 'conversation'),
        project_id: projectId,
        selected_agent_id: readString(tokens, 'agent'),
        model_id: readString(tokens, 'model'),
        image_generation_model_id: readString(tokens, 'image-model'),
        reasoning_effort: readString(tokens, 'reasoning'),
        research_scope: readJsonInput(tokens, 'research-scope', readTextFile),
        executor_name: readString(tokens, 'executor') ?? detectedExecutor,
      });
      return { kind: 'command', request, pretty };
    }
    case 'list': {
      assertAllowedOptions(tokens, ['limit', 'cursor', 'search', 'project']);
      if (tokens.positionals.length > 0) usageError('list does not accept positional arguments');
      const request = ConversationControlListRequestSchema.parse({
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        command: 'list',
        limit: readPositiveInteger(tokens, 'limit', 30),
        cursor: readString(tokens, 'cursor'),
        search: readString(tokens, 'search'),
        project_id: readString(tokens, 'project'),
      });
      return { kind: 'command', request, pretty };
    }
    case 'projects': {
      const [action = 'list', identity] = tokens.positionals;
      assertAllowedOptions(tokens, action === 'create' ? ['description']
        : action === 'update' ? ['name', 'description'] : action === 'delete' ? ['yes'] : []);
      const base = { schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION, command: 'projects', action };
      // 描述允许显式空字符串以清空；名称交由共享合同 trim 后验证，不能把空名称当作未提供。
      const description = tokens.options.get('description');
      const name = tokens.options.get('name');
      let input: unknown;
      if (action === 'list' && tokens.positionals.length <= 1) input = base;
      else if (action === 'get' && tokens.positionals.length === 2) {
        input = { ...base, project_id: identity?.trim() };
      } else if (action === 'delete' && tokens.positionals.length === 2) {
        if (!readBoolean(tokens, 'yes')) usageError('projects delete requires --yes; only empty ordinary projects can be deleted');
        input = { ...base, project_id: identity?.trim(), confirm: true };
      } else if (action === 'create' && tokens.positionals.length === 2) {
        input = { ...base, input: { name: identity, description } };
      } else if (action === 'update' && tokens.positionals.length === 2) {
        input = { ...base, project_id: identity?.trim(), updates: { name, description } };
      } else usageError(`Invalid arguments for projects ${action}`);
      const request = ConversationControlProjectsRequestSchema.parse(input);
      return { kind: 'command', request, pretty };
    }
    case 'models': {
      assertAllowedOptions(tokens, []);
      if (tokens.positionals.length > 0) usageError('models does not accept positional arguments');
      const request = ConversationControlModelsRequestSchema.parse({
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        command: 'models',
      });
      return { kind: 'command', request, pretty };
    }
    case 'messages': {
      assertAllowedOptions(tokens, ['limit', 'before', 'after']);
      const conversationId = requireConversationId(tokens, 'messages');
      const before = readString(tokens, 'before');
      const after = readString(tokens, 'after');
      if (before && after) usageError('messages accepts only one of --before or --after');
      const requestFields = {
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        command: 'messages',
        conversation_id: conversationId,
        limit: readPositiveInteger(tokens, 'limit', 80),
      } as const;
      // tail 合同没有 cursor 字段；不能用 cursor: undefined 伪装“字段缺席”，
      // 否则 strict 判别 schema 会把合法默认命令拒绝掉。
      const request = ConversationControlMessagesRequestSchema.parse(
        before
          ? { ...requestFields, window: 'before', cursor: Number(before) }
          : after
            ? { ...requestFields, window: 'after', cursor: Number(after) }
            : { ...requestFields, window: 'tail' },
      );
      return { kind: 'command', request, pretty };
    }
    case 'status': {
      assertAllowedOptions(tokens, ['run', 'watch', 'interval', 'timeout']);
      const watch = readBoolean(tokens, 'watch');
      if (watch && pretty) {
        usageError('--pretty cannot be combined with status --watch because watch output is JSONL');
      }
      const request = ConversationControlStatusRequestSchema.parse({
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        command: 'status',
        conversation_id: requireConversationId(tokens, 'status'),
        expected_run_id: readString(tokens, 'run'),
      });
      return {
        kind: 'status',
        request,
        watch,
        intervalMs: readPositiveInteger(tokens, 'interval', 1000),
        timeoutMs: readPositiveInteger(tokens, 'timeout', 60 * 60 * 1000),
        pretty,
      };
    }
    case 'resume': {
      assertAllowedOptions(tokens, ['run', 'timeout']);
      const runId = readString(tokens, 'run');
      if (!runId) usageError('resume requires --run <id> to identify the exact paused run');
      return {
        kind: 'resume',
        conversationId: requireConversationId(tokens, 'resume'),
        runId,
        timeoutMs: readPositiveInteger(tokens, 'timeout', 60_000),
        pretty,
      };
    }
    case 'approvals':
    case 'approval-reply': {
      assertAllowedOptions(tokens, command === 'approvals' ? ['run'] : ['run', 'request', 'choice', 'reason']);
      const runId = readString(tokens, 'run');
      if (!runId) usageError(`${command} requires --run <id> to identify the exact approval scope`);
      const identity = {
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        command: 'command_approvals',
        conversation_id: requireConversationId(tokens, command),
        run_id: runId,
      } as const;
      const request = ConversationControlCommandApprovalsRequestSchema.parse(
        command === 'approvals'
          ? { ...identity, action: 'list' }
          : {
              ...identity,
              action: 'reply',
              approval_request_id: readString(tokens, 'request'),
              choice: readString(tokens, 'choice'),
              deny_reason: readString(tokens, 'reason'),
            }
      );
      return { kind: 'command', request, pretty };
    }
    case 'respond': {
      assertAllowedOptions(tokens, [
        'interaction', 'approve', 'skip', 'submit-json', 'submit-file', 'modify-json', 'modify-file', 'project',
      ]);
      const responseKinds = [
        readBoolean(tokens, 'approve') ? 'approve' : undefined,
        readBoolean(tokens, 'skip') ? 'skip' : undefined,
        hasJsonInput(tokens, 'submit') ? 'submit' : undefined,
        hasJsonInput(tokens, 'modify') ? 'modify' : undefined,
      ].filter((kind): kind is 'approve' | 'skip' | 'submit' | 'modify' => kind !== undefined);
      if (responseKinds.length !== 1) {
        usageError('respond requires exactly one response option');
      }
      const responseKind = responseKinds[0];
      if (!responseKind) usageError('respond requires a response option');
      const response = responseKind === 'approve' || responseKind === 'skip'
        ? { kind: responseKind }
        : { kind: responseKind, value: readJsonInput(tokens, responseKind, readTextFile) };
      const request = ConversationControlRespondRequestSchema.parse({
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        command: 'respond',
        conversation_id: requireConversationId(tokens, 'respond'),
        expected_interaction_id: readString(tokens, 'interaction'),
        response,
        project_id: readString(tokens, 'project'),
      });
      return { kind: 'command', request, pretty };
    }
    case 'stop': {
      assertAllowedOptions(tokens, ['run', 'reason', 'timeout']);
      const request = ConversationControlStopRequestSchema.parse({
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        command: 'stop',
        conversation_id: requireConversationId(tokens, 'stop'),
        expected_run_id: readString(tokens, 'run'),
        reason: readString(tokens, 'reason') ?? 'terminated by linnya CLI',
      });
      return { kind: 'stop', request, pretty,
        timeoutMs: readPositiveInteger(tokens, 'timeout', 60_000) };
    }
    case 'result': {
      assertAllowedOptions(tokens, ['run']);
      const request = ConversationControlResultRequestSchema.parse({
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        command: 'result',
        conversation_id: requireConversationId(tokens, 'result'),
        run_id: readString(tokens, 'run'),
      });
      return { kind: 'command', request, pretty };
    }
    case 'audit': {
      if (tokens.positionals[0] === 'level') {
        assertAllowedOptions(tokens, []);
        if (tokens.positionals.length > 2) usageError('audit level accepts at most one level');
        return { kind: 'command', pretty, request: ConversationControlAuditLevelRequestSchema.parse({
          schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION, command: 'audit_level',
          level: tokens.positionals[1],
        }) };
      }
      assertAllowedOptions(tokens, ['run']);
      const request = ConversationControlAuditRequestSchema.parse({
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        command: 'audit',
        conversation_id: requireConversationId(tokens, 'audit'),
        run_id: readString(tokens, 'run'),
      });
      return { kind: 'command', request, pretty };
    }
    case 'tools': {
      const action = tokens.positionals[0];
      if (action === 'web') {
        assertAllowedOptions(tokens, []);
        const mode = tokens.positionals[1];
        if (tokens.positionals.length !== 2 || !['on', 'off', 'status'].includes(mode ?? '')) {
          usageError('tools web requires exactly one of: on, off, status');
        }
        const request = ConversationControlWebToolAccessRequestSchema.parse({
          schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
          command: 'tools',
          action: 'web_access',
          ...(mode === 'status' ? {} : { enabled: mode === 'on' }),
        });
        return { kind: 'command', request, pretty };
      }
      if (action === 'list') {
        assertAllowedOptions(tokens, PROJECT_WITHOUT_EFFECT);
        if (tokens.positionals.length !== 1) usageError('tools list does not accept arguments');
        const request = ConversationControlToolsListRequestSchema.parse({
          schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
          command: 'tools',
          action: 'list',
        });
        return { kind: 'command', request, pretty };
      }
      if (action === 'describe') {
        assertAllowedOptions(tokens, PROJECT_WITHOUT_EFFECT);
        if (tokens.positionals.length !== 2) {
          usageError('tools describe requires exactly one tool name');
        }
        const request = ConversationControlToolsDescribeRequestSchema.parse({
          schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
          command: 'tools',
          action: 'describe',
          tool_name: tokens.positionals[1],
        });
        return { kind: 'command', request, pretty };
      }
      if (action === 'call') {
        assertAllowedOptions(tokens, [...HOST_INVOCATION_OPTIONS, 'args-json', 'args-file', 'omit-args']);
        if (tokens.positionals.length !== 2) {
          usageError('tools call requires exactly one tool name');
        }
        const toolName = tokens.positionals[1];
        if (!ConversationControlToolNameSchema.safeParse(toolName).success) {
          usageError(`There is no tool named ${toolName}; linnya tools list shows the tools. `
            + 'Commands such as linnya history or linnya base run directly, without tools call.');
        }
        const { session, wait } = readHostInvocation(tokens, detectedExecutor);
        return {
          kind: 'tool-call',
          omitArgs: tokens.options.has('omit-args'),
          request: ConversationControlToolsCallRequestSchema.parse({
            schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
            command: 'tools',
            action: 'call',
            tool_name: toolName,
            args: readJsonInput(tokens, 'args', readTextFile) ?? {},
            ...session,
          }),
          ...wait,
        };
      }
      usageError('tools requires one of: list, describe, call, web');
    }
  }
}

export function parseCliInvocation(
  argv: readonly string[],
  readTextFile: ReadCliTextFile = readCliTextFile,
  /** 从环境认出的外部 Agent 名称；`--executor` 显式给出时以显式的为准。 */
  detectedExecutor?: string,
): LinnyaCliInvocation {
  // pnpm run script -- ... 与直接调用共享同一入口；仅移除命令前的分隔符。
  if (argv[0] === '--') return parseCliInvocation(argv.slice(1), readTextFile, detectedExecutor);
  if (argv.length === 0) return { kind: 'help' };
  if (argv[0] === '--help' || argv[0] === '-h') return { kind: 'help' };
  if (argv[0] === '--version' || argv[0] === '-v' || argv[0] === 'version') {
    if (argv.length !== 1) usageError('version does not accept arguments');
    return { kind: 'version' };
  }
  const command = argv[0];
  if (command === 'help') return { kind: 'help' };
  if (command.startsWith('-')) usageError('Give the command first, then its options. linnya --help lists the commands.');
  // wait 保持终端连接；决策卡的其余操作和其他项目命令走同一入口。
  if (command === 'decisions' && argv[1] === 'wait' && !asksForLinnyaCommandHelp(argv)) {
    const tokens = parseTokens(argv.slice(1));
    assertAllowedOptions(tokens, []);
    const id = tokens.positionals[1];
    if (!id || tokens.positionals.length !== 2) usageError('decisions wait CARD_ID');
    return { kind: 'decision-wait', id, pretty: readBoolean(tokens, 'pretty') };
  }
  if (!isTerminalLinnyaCommand(command)) {
    try {
      return parseHostCommand(argv, detectedExecutor);
    } catch (error) {
      throw withCorrectForm(error, HOST_COMMAND_FORM);
    }
  }
  const args = argv.slice(1);
  try {
    const tokens = parseTokens(args);
    if (readBoolean(tokens, 'help')) return { kind: 'command-help', command };
    const invocation = parseTerminalCommand(command, tokens, readTextFile, detectedExecutor);
    // 最终再走顶层 union，防止各命令构造器与 wire 合同发生漂移。
    if (
      invocation.kind === 'command'
      || invocation.kind === 'status'
      || invocation.kind === 'stop'
      || invocation.kind === 'tool-call'
    ) {
      ConversationControlCommandRequestSchema.parse(invocation.request);
    }
    return invocation;
  } catch (error) {
    throw withCorrectForm(error, formatTerminalCommandForms(command, args));
  }
}

/** 只说哪里不对，调用方还要再查一次帮助；把这条命令的正确写法接在后面。 */
function withCorrectForm(error: unknown, form: string): unknown {
  const reason = error instanceof ZodError ? error.issues[0]?.message ?? 'Invalid arguments'
    : error instanceof LinnyaCliError && error.code === 'invalid_request' ? error.message : undefined;
  if (reason === undefined) return error;
  return new LinnyaCliError('invalid_request', `${reason}\n${form}`);
}

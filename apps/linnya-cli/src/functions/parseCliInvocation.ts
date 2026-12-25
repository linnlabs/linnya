import { AGENT_SKILL_TARGETS, findAgentSkillTarget } from '@app/schemas/agent-skill';
import { describeLinnyaCommandElsewhere, findLinnyaCommand, isSharedLinnyaCommand, type SharedLinnyaCommandName } from '@app/schemas/linnya-commands';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ConversationControlSkillsRequestSchema } from '@app/schemas';
import {
  CONVERSATION_CONTROL_CORE_CLI_TOOL_NAME,
  CONVERSATION_CONTROL_PLUGIN_CLI_TOOL_NAME,
  CONVERSATION_CONTROL_SCHEMA_VERSION,
  ConversationControlAuditRequestSchema,
  ConversationControlAuditLevelRequestSchema,
  ConversationControlCommandRequestSchema,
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
  ConversationControlToolsCallRequestSchema,
  ConversationControlToolsDescribeRequestSchema,
  ConversationControlToolsListRequestSchema,
  ConversationControlWebToolAccessRequestSchema,
} from '@app/schemas';
import { LinnyaCliError, type LinnyaCliInvocation, type ToolCallInvocation } from '../definitions/cli';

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

/** 同步读取 UTF-8 文本；测试可替换，CLI 默认读本机文件。 */
export type ReadCliTextFile = (path: string) => string;

const readCliTextFile: ReadCliTextFile = path => readFileSync(path, 'utf8');

type JsonInputName = 'args' | 'research-scope' | 'submit' | 'modify';

/**
 * `tools call plugin_cli --input-file PATH`：把本机一份 UTF-8 文本放进 plugin_cli 的 `input_files`，
 * Linnya 先把它写到会话目录 `inputs/<文件名>`，插件命令再按 `conversation:/inputs/<文件名>` 读
 * （例如画布的操作批次）。外部 Agent 只需写一份普通文件，不必把文件内容转义进参数 JSON。
 * CLI 只填 plugin_cli 自己的这个参数，不解析插件 argv。
 */
function readToolCallArgs(tokens: ParsedTokens, toolName: string | undefined, readTextFile: ReadCliTextFile): unknown {
  const args = readJsonInput(tokens, 'args', readTextFile) ?? {};
  const inputFile = readString(tokens, 'input-file');
  if (!inputFile) return args;
  if (toolName !== CONVERSATION_CONTROL_PLUGIN_CLI_TOOL_NAME) usageError('--input-file only applies to tools call plugin_cli');
  if (typeof args !== 'object' || args === null || Array.isArray(args)) usageError('tools call arguments must be a JSON object');
  if ('input_files' in args) usageError('--input-file and input_files in the arguments are mutually exclusive');
  const text = readLocalFile('input-file', inputFile, 'UTF-8 text', readTextFile);
  return { ...args, input_files: [{ name: path.basename(inputFile), text }] };
}

/**
 * 读本机文件失败时说清楚到底找的是哪个文件。相对路径按 CLI 进程的工作目录解析，
 * 而经 `pnpm linnya:cli` 等脚本入口运行时，工作目录是脚本所在目录，不是调用方的 Shell 目录；
 * 只说“必须是可读文件”时，调用方看不出路径被解析到了别处。
 */
function readLocalFile(option: string, file: string, kind: string, readTextFile: ReadCliTextFile): string {
  try {
    return readTextFile(file);
  } catch (error) {
    const resolved = path.resolve(file);
    const where = path.isAbsolute(file)
      ? resolved
      : `${resolved} (relative to the working directory ${process.cwd()}; pass an absolute path to read another location)`;
    const reason = error instanceof Error ? `: ${error.message}` : '';
    usageError(`--${option} must name a readable ${kind} file; could not read ${where}${reason}`);
  }
}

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
  const content = readLocalFile(`${name}-file`, file, 'UTF-8 JSON', readTextFile);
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

const SHARED_COMMAND_OPTIONS = ['conversation', 'project', 'new-session', 'executor', 'interval', 'timeout'];

/**
 * 两边共用的命令：只取走终端自己的选项，其余参数原样交给 Host 里的同一条命令解析。
 * 这里不认识命令自己的选项，它增加参数时终端不用跟着改。
 */
function parseSharedCommand(
  command: SharedLinnyaCommandName,
  args: readonly string[],
  detectedExecutor: string | undefined,
): LinnyaCliInvocation {
  const separator = args.indexOf('--');
  const end = separator < 0 ? args.length : separator;
  const own: string[] = [];
  const argv: string[] = [command];
  for (let index = 0; index < end; index += 1) {
    const token = args[index];
    const name = token === '-h' ? 'help' : /^--([^=]+)/u.exec(token)?.[1] ?? '';
    if (![...SHARED_COMMAND_OPTIONS, 'pretty', 'help'].includes(name)) {
      argv.push(token);
      continue;
    }
    own.push(token);
    if (!token.includes('=') && !BOOLEAN_OPTIONS.has(name) && index + 1 < end) own.push(args[index += 1]);
  }
  argv.push(...args.slice(end));

  const tokens = parseTokens(own);
  if (readBoolean(tokens, 'help') || args.length === 0 || args[0] === 'help') return { kind: 'shared-command-help', command };
  if (!tokens.options.has('project') && !tokens.options.has('conversation')) {
    usageError(`linnya ${command} needs --project <id> or --conversation <id>. Run linnya projects to list the projects.`);
  }
  return {
    kind: 'shared-command',
    ...parseToolCall(tokens, CONVERSATION_CONTROL_CORE_CLI_TOOL_NAME, { argv }, detectedExecutor),
  };
}

/** 调用一个工具时共用的部分：在哪个会话运行、报什么名字、等多久。 */
function parseToolCall(
  tokens: ParsedTokens,
  toolName: string | undefined,
  args: unknown,
  detectedExecutor: string | undefined,
): ToolCallInvocation {
  return {
    request: ConversationControlToolsCallRequestSchema.parse({
      schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
      command: 'tools',
      action: 'call',
      tool_name: toolName,
      args,
      conversation_id: readString(tokens, 'conversation'),
      project_id: readString(tokens, 'project'),
      ...(tokens.options.has('new-session') ? { new_session: true } : {}),
      executor_name: readString(tokens, 'executor') ?? detectedExecutor,
    }),
    intervalMs: readPositiveInteger(tokens, 'interval', 250),
    timeoutMs: readPositiveInteger(tokens, 'timeout', 60_000),
    pretty: readBoolean(tokens, 'pretty'),
  };
}

function parseCommand(
  command: string,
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
        if (!name || !from || tokens.positionals.length > 3) usageError('skills write NAME [PATH] --from FILE [--create]');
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
      } else usageError('Invalid skills command. Use --help for the supported forms.');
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
      } else usageError('projects requires list, get ID, create NAME [--description TEXT], update ID [--name NAME] [--description TEXT], or delete ID --yes');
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
        assertAllowedOptions(tokens, []);
        if (tokens.positionals.length !== 1) usageError('tools list does not accept arguments');
        const request = ConversationControlToolsListRequestSchema.parse({
          schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
          command: 'tools',
          action: 'list',
        });
        return { kind: 'command', request, pretty };
      }
      if (action === 'describe') {
        assertAllowedOptions(tokens, []);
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
        assertAllowedOptions(tokens, [...SHARED_COMMAND_OPTIONS, 'args-json', 'args-file', 'input-file', 'omit-args']);
        if (tokens.positionals.length !== 2) {
          usageError('tools call requires exactly one tool name');
        }
        const toolName = tokens.positionals[1];
        return {
          kind: 'tool-call',
          omitArgs: tokens.options.has('omit-args'),
          ...parseToolCall(tokens, toolName, readToolCallArgs(tokens, toolName, readTextFile), detectedExecutor),
        };
      }
      usageError('tools requires one of: list, describe, call, web');
    }
    default: {
      // 这个名字是对话 Shell 里的内建命令时，说明该去哪里用，而不是报未知命令。
      const elsewhere = findLinnyaCommand(command);
      usageError(elsewhere?.environment === 'agent_shell'
        ? describeLinnyaCommandElsewhere(elsewhere)
        : `Unknown command: ${command}`);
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
  if (isSharedLinnyaCommand(command)) return parseSharedCommand(command, argv.slice(1), detectedExecutor);
  const tokens = parseTokens(argv.slice(1));
  if (command === 'help' || readBoolean(tokens, 'help')) return { kind: 'help' };
  const invocation = parseCommand(command, tokens, readTextFile, detectedExecutor);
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
}

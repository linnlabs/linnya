import { submitInboxEntries } from '../adapters/httpConversationControlClient';
import { readInboxInput } from './readInboxInput';
import { buildLinnyaAgentSkill } from '@app/schemas/agent-skill';
import { installAgentSkill } from './installAgentSkill';
import type { ConversationControlConnectionContext } from '@app/schemas';
import { resolveCliSourceCheckout } from '../functions/resolveCliSourceCheckout';
import { readFile } from 'node:fs/promises';
import { ConversationControlCapabilitySchema } from '@app/schemas';
import { ZodError } from 'zod';
import type { ConversationControlProgressFrame } from '@app/schemas';
import {
  LINNYA_CLI_EXIT,
  LINNYA_CLI_VERSION,
  LINNYA_CLI_BUILD_ID,
  LinnyaCliError,
  describeUnavailableCapability,
  type ConversationControlConnectionPort,
  type LinnyaCliIo,
  type LinnyaCliRuntimeLauncherPort,
} from '../definitions/cli';
import { createBundledCliRuntimeLauncher } from '../adapters/bundledCliRuntimeLauncher';
import { detectCliExecutor } from '../functions/detectCliExecutor';
import { parseCliInvocation } from '../functions/parseCliInvocation';
import { formatCliCommandHelp, formatCliHelp } from '../functions/formatCliHelp';
import { exitCodeForError, projectCliError } from '../functions/projectCliError';
import { createConversationControlConnection } from './createConversationControlConnection';
import { reportApprovalNeedingUser } from './reportApprovalNeedingUser';
import { watchConversationStatus } from './watchConversationStatus';
import { executeToolCall } from './executeToolCall';
import { runHostCommand } from './runHostCommand';
import { stopConversationRun } from './stopConversationRun';
import { waitForDecision } from './waitForDecision';
import { resumeConversationRun } from './resumeConversationRun';

interface RunCliOptions {
  readonly connection?: ConversationControlConnectionPort;
  readonly io?: LinnyaCliIo;
  readonly now?: () => number;
  readonly sleep?: (durationMs: number) => Promise<void>;
  readonly runtimeLauncher?: LinnyaCliRuntimeLauncherPort;
  /** 用来认出是哪个外部 Agent 在调用；默认读当前进程环境。 */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

function serialize(value: unknown, pretty: boolean): string {
  return `${JSON.stringify(value, null, pretty ? 2 : undefined)}\n`;
}

export async function runCli(
  argv: readonly string[],
  options: RunCliOptions = {},
): Promise<number> {
  const io = options.io ?? {
    write: text => process.stdout.write(text),
    writeError: text => process.stderr.write(text),
  };

  let connectionContext: ConversationControlConnectionContext = { source_root: null, branch: null, state: 'not_connected', instance: null };
  try {
    const sourceCheckout = resolveCliSourceCheckout();
    connectionContext = { ...connectionContext, source_root: sourceCheckout?.root ?? null, branch: sourceCheckout?.branch ?? null };
    let invocation;
    try {
      invocation = parseCliInvocation(argv, undefined, detectCliExecutor(options.env ?? process.env));
    } catch (error: unknown) {
      if (error instanceof LinnyaCliError) throw error;
      if (error instanceof ZodError) {
        throw new LinnyaCliError(
          'invalid_request',
          error.issues[0]?.message ?? 'Invalid CLI arguments',
        );
      }
      throw error;
    }

    if (invocation.kind === 'help') {
      io.write(formatCliHelp());
      return LINNYA_CLI_EXIT.success;
    }
    if (invocation.kind === 'command-help') {
      io.write(formatCliCommandHelp(invocation.command));
      return LINNYA_CLI_EXIT.success;
    }
    if (invocation.kind === 'version') {
      io.write(`${LINNYA_CLI_VERSION} (${LINNYA_CLI_BUILD_ID === 'source' ? 'source' : `bundle ${LINNYA_CLI_BUILD_ID}`})\n`);
      return LINNYA_CLI_EXIT.success;
    }
    // 技能安装只读写本机文件，不需要 App 在运行。
    if (invocation.kind === 'agent-setup-skill') {
      io.write(buildLinnyaAgentSkill());
      return LINNYA_CLI_EXIT.success;
    }
    if (invocation.kind === 'agent-setup-install') {
      const receipt = await installAgentSkill(invocation.target, invocation.scope);
      io.write(serialize({ schema_version: 1, ok: true, command: 'agent-setup', ...receipt }, invocation.pretty));
      return LINNYA_CLI_EXIT.success;
    }
    if (invocation.kind === 'runtime-start') {
      const launcher = options.runtimeLauncher ?? createBundledCliRuntimeLauncher();
      await launcher.run({
        workspaceDirectory: invocation.workspaceDirectory,
        apiPort: invocation.apiPort,
        qdrantPort: invocation.qdrantPort,
        allowExternalCommandApproval: invocation.allowExternalCommandApproval,
        onReady(identity) {
          io.write(serialize({
            schema_version: 1,
            ok: true,
            command: 'runtime',
            state: 'ready',
            runtime: {
              pid: identity.pid,
              application_version: identity.applicationVersion,
              api_port: identity.apiPort,
              database_ready: identity.databaseReady,
            },
          }, invocation.pretty));
        },
      });
      return LINNYA_CLI_EXIT.success;
    }

    const connection = options.connection ?? createConversationControlConnection({ sourceCheckout });
    const client = await connection.connect();
    connectionContext = { ...connectionContext, state: 'connected', instance: client.handshake.instance };
    if (invocation.kind === 'inbox-receive') {
      const receipt = await submitInboxEntries(client.descriptor, invocation.projectId, await readInboxInput());
      io.write(serialize(receipt, invocation.pretty));
      return receipt.results.some(row => row.status === 'rejected') ? LINNYA_CLI_EXIT.usage : LINNYA_CLI_EXIT.success;
    }
    if (invocation.kind === 'skill-write') {
      const content = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(invocation.file));
      let expected: string | null = null;
      if (!invocation.create) {
        const previous = await client.execute({ schema_version: 1, command: 'skills',
          request: { action: 'read', name: invocation.name, path: invocation.path } });
        if (previous.command !== 'skills' || previous.result.action !== 'read') {
          throw new LinnyaCliError('protocol_incompatible', 'Expected skill file content');
        }
        expected = previous.result.content;
      }
      const response = await client.execute({ schema_version: 1, command: 'skills',
        request: { action: 'write', name: invocation.name, path: invocation.path,
          content, expected_content: expected } });
      io.write(serialize(response, invocation.pretty));
      return LINNYA_CLI_EXIT.success;
    }
    if (invocation.kind === 'doctor') {
      io.write(serialize({
        schema_version: 1, ok: true, command: 'doctor',
        cli: { version: LINNYA_CLI_VERSION, build_id: LINNYA_CLI_BUILD_ID,
          mode: LINNYA_CLI_BUILD_ID === 'source' ? 'source' : 'bundle' },
        app: { version: client.handshake.app_version, instance_id: client.handshake.app_instance_id, ...client.handshake.instance },
        protocol_version: client.handshake.protocol_version,
        capabilities: client.handshake.capabilities,
        // 握手只列出可用能力；缺席的能力在这里给出原因，避免只能靠对照 help 发现 audit 不可用。
        unavailable_capabilities: ConversationControlCapabilitySchema.options
          .filter(capability => !client.handshake.capabilities.includes(capability))
          .map(capability => ({ capability, reason: describeUnavailableCapability(capability) })),
        limits: client.handshake.limits,
      }, invocation.pretty));
      return LINNYA_CLI_EXIT.success;
    }
    if (invocation.kind === 'decision-wait') {
      const outcome = await waitForDecision({ id: invocation.id, client, connection, sleep: options.sleep });
      io.write(serialize(outcome.response, invocation.pretty));
      // 撤回或被替换时没有答复可用，非零退出让 `wait && 后续命令` 停下。
      return outcome.answered ? LINNYA_CLI_EXIT.success : LINNYA_CLI_EXIT.conflict;
    }
    if (invocation.kind === 'stop') {
      const response = await stopConversationRun({ client, request: invocation.request,
        timeoutMs: invocation.timeoutMs, now: options.now });
      io.write(serialize(response, invocation.pretty));
      return LINNYA_CLI_EXIT.success;
    }
    if (invocation.kind === 'resume') {
      const response = await resumeConversationRun({
        client,
        conversationId: invocation.conversationId,
        runId: invocation.runId,
        timeoutMs: invocation.timeoutMs,
      });
      io.write(serialize(response, invocation.pretty));
      return LINNYA_CLI_EXIT.success;
    }
    if (invocation.kind === 'host-command') {
      return await runHostCommand({ client, invocation, io, now: options.now, sleep: options.sleep });
    }
    if (invocation.kind === 'tool-call') {
      const result = await executeToolCall({
        client,
        request: invocation.request,
        intervalMs: invocation.intervalMs,
        timeoutMs: invocation.timeoutMs,
        now: options.now,
        sleep: options.sleep,
      });
      const { tool } = result;
      const output = serialize(
        invocation.omitArgs ? { ...result, tool: { ...tool, payload: { ...tool.payload, args: undefined } } } : result,
        invocation.pretty,
      );
      if (result.ok) {
        io.write(output);
        return LINNYA_CLI_EXIT.success;
      }
      io.writeError(output);
      return LINNYA_CLI_EXIT.internal;
    }
    if (invocation.kind === 'status' && invocation.watch) {
      const settled = await watchConversationStatus({
        client,
        request: invocation.request,
        intervalMs: invocation.intervalMs,
        timeoutMs: invocation.timeoutMs,
        writeFrame: (frame: ConversationControlProgressFrame) => io.write(serialize(frame, false)),
        now: options.now,
        sleep: options.sleep,
      });
      await reportApprovalNeedingUser(client, settled);
      return LINNYA_CLI_EXIT.success;
    }

    const response = await client.execute(invocation.request);
    io.write(serialize(response, invocation.pretty));
    // 传输成功不等于审批被接纳；竞争窗口里已结算的请求不能被脚本记成获准。
    if (response.command === 'command_approvals' && response.action === 'reply'
      && response.status === 'stale') return LINNYA_CLI_EXIT.conflict;
    return LINNYA_CLI_EXIT.success;
  } catch (error: unknown) {
    const projected = projectCliError(error, connectionContext);
    io.writeError(serialize(projected, false));
    return exitCodeForError(projected.error.code);
  }
}

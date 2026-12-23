import { buildLinnyaAgentSkill } from '@app/schemas/agent-skill';
import { installAgentSkill } from './installAgentSkill';
import { formatLinnyaCommandOverview } from '@app/schemas/linnya-commands';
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
import { printedToolMessage } from '../functions/summarizeEchoedToolArgs';
import { exitCodeForError, projectCliError } from '../functions/projectCliError';
import { createConversationControlConnection } from './createConversationControlConnection';
import { reportApprovalNeedingUser } from './reportApprovalNeedingUser';
import { watchConversationStatus } from './watchConversationStatus';
import { executeToolCall } from './executeToolCall';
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

export function linnyaCliUsage(): string {
  return [
    'Linnya conversation CLI',
    '',
    'Usage:',
    '  linnya doctor [--pretty]   Check CLI build, App connection, protocol and capabilities (read-only)',
    '  linnya agent-setup skill   Print the Linnya skill for external agents (plain Markdown; save it as your own skill or rule)',
    '  linnya agent-setup install --agent claude-code|codex|antigravity [--scope global|project]',
    '  linnya runtime start [--workspace PATH] [--api-port PORT] [--qdrant-port PORT] [--allow-external-approval]',
    '  linnya --version          Show version and source/bundle build identity',
    '  linnya --help             Show this help (also -h or <command> --help)',
    '  linnya send <message> --project ID [--conversation ID] [--agent ID] [--model ID] [--image-model ID] [--reasoning LEVEL] [--executor NAME]',
    '    Research: --agent research_v1; optional --research-scope-json JSON | --research-scope-file PATH for explicit material scope (question, reader, task_type, materials, optional time_range)',
    '  linnya skills list | read NAME [PATH] | validate DIRECTORY',
    '  linnya skills install|update NAME --from DIRECTORY',
    '  linnya skills remove NAME',
    '  linnya skills edit NAME [PATH] --old TEXT --new TEXT',
    '  linnya skills write NAME [PATH] --from FILE [--create]',
    '  linnya models',
    '  linnya projects [list]',
    '  linnya projects get <project-id>',
    '  linnya projects create <name> [--description TEXT]',
    '  linnya projects update <project-id> [--name NAME] [--description TEXT]',
    '  linnya projects delete <project-id> --yes',
    '  linnya list [--limit N] [--cursor CURSOR] [--search TEXT] [--project ID]',
    '  linnya messages <conversation-id> [--before N | --after N] [--limit N]',
    '  linnya status <conversation-id> [--run ID] [--watch] [--interval MS] [--timeout MS]',
    '  linnya resume <conversation-id> --run ID [--timeout MS]',
    '  linnya approvals <conversation-id> --run ID',
    '  linnya approval-reply <conversation-id> --run ACTUAL_RUN_ID --request ID --choice deny [--reason TEXT]',
    '  linnya approval-reply <conversation-id> --run ACTUAL_RUN_ID --request ID --choice allow_once|allow_for_conversation   (only when the user allowed it)',
    '  linnya respond <conversation-id> --interaction ID (--approve | --skip | --submit-json JSON | --submit-file PATH | --modify-json JSON | --modify-file PATH) [--project ID]',
    '  linnya stop <conversation-id> [--run ID] [--reason TEXT] [--timeout MS]',
    '  linnya result <conversation-id> [--run ID]',
    '  linnya audit <conversation-id> [--run ID]',
    '  linnya audit level [off|behavior|response|stream]',
    '  linnya decisions wait <card-id>   Wait until the user answers a decision card you submitted, then print the answer',
    '  linnya tools list',
    '  linnya tools web <on|off|status>',
    '  linnya tools describe <tool-name>',
    '  linnya tools call <tool-name> (--conversation ID | --project ID [--new-session]) [--args-json JSON | --args-file PATH] [--input-file PATH] [--omit-args] [--interval MS] [--timeout MS] [--executor NAME]',
    '',
    'Output:',
    '  Single commands write one JSON value to stdout. status --watch writes JSONL frames.',
    '  Errors write one stable JSON value to stderr. --pretty is available for single commands.',
    '',
    'Workflow:',
    '  list without --project shows unprojected conversations only, not a global list.',
    '  Run doctor, projects and models first; use the returned project/model IDs with send.',
    '  An empty Workspace can use projects create NAME before send. Creating or updating a project preserves the Desktop selection.',
    '  projects update requires at least one field; --description="" clears the description.',
    '  projects delete --yes deletes an empty ordinary project only. Linked content, including deleted history, blocks deletion; there is no --force.',
    '  Non-empty projects must be deleted manually by the user in the Linnya desktop app; do not clear their content to retry CLI deletion.',
    '  To author without a Linnya model: read the guide for the document type (skills list, skills read NAME), write with tools call write_file / edit_file,',
    '  then run plugin commands with tools call plugin_cli (a slide deck: inspect for diagnostics, render for page screenshots, export for .pptx).',
    '  Continue a truncated read_file with tools call tool_output_read --conversation ID using the original blob_id and character offset.',
    '  With Web off, only verified read_file output from the same conversation and tool instance is available.',
    '  For pending items, use linnya tools call core_cli --project ID --args-json \'{"argv":["needs","list"]}\'.',
    '  Use ["needs","confirm"] only on explicit user request. Confirm in the Linnya window. Timeout or disconnect withdraws the pending list.',
    '  To ask the user to choose between options, use ["decisions","create",...] with core_cli; run ["decisions","--help"] first. The card waits in Linnya.',
    '  To continue when the user answers, run "linnya decisions wait CARD_ID" as a background command. It prints the answer and exits 0; exit 6 means the card was withdrawn or replaced.',
    '  It makes no model calls, has no time limit, and keeps waiting while the App is closed. Otherwise read the answer later with ["decisions","show","CARD_ID"]; do not poll.',
    '  Use tools call core_cli for history, diff, restore and agents. Check history first. Only restore at the user\'s request.',
    '  Example: linnya tools call core_cli --project ID --args-json \'{"argv":["restore","workspace:/deck.slides","--to","1","--yes"]}\'',
    '  Restore creates a new current version and clears failed drafts. Review pending text edits in the app first.',
    '  A canvas is edited only through plugin_cli (plugin_id canvas): read/show/find to look, apply with an operation batch, arrange, render.',
    '  Give a plugin command an input file with --input-file PATH: it is written to conversation:/inputs/<file name> first, so pass that locator in argv',
    '  (for example "--ops-file", "conversation:/inputs/batch.json"). Canvas edits become one change group the user can withdraw;',
    '  a large deletion or move returns pending and waits for the user to allow it in the app.',
    '  agent-setup works without the App. install only creates the skill or updates a copy Linnya installed and nobody edited; an edited copy is kept (outcome kept_modified).',
    '  Save receipt.conversation_id and receipt.run_id, then status <conversation-id> --run <run-id> --watch.',
    '  send always requires --project; with --conversation it must match the saved project. The saved Agent is inherited unless --agent is supplied.',
    '  stop --run is safe to repeat and waits for tool/persistence settlement (default 60000ms).',
    '  resume requires an exact settled paused run; awaiting_user must use respond.',
    '  Shell approval is separate from respond: use approvals to inspect exact run/subtree requests, then approval-reply with the pending agent_run_id.',
    '  Only the user approves commands by default. approvals reports external_approval.permitted; when false, an allow reply fails with approval_requires_user (exit 9): tell the user what the message says instead of retrying. deny always works, and --reason is passed to the agent that proposed the command.',
    '  status --watch returns when command_approvals contains awaiting_reply; it never auto-approves commands. When only the user may approve, it exits 9 with approval_requires_user: tell the user and stop, do not poll.',
    '  send and tools call label who is calling, so the user can tell agents apart in the conversation and in change records. Claude Code and Codex are recognised from their environment; other agents pass --executor NAME (up to 40 characters). The name is a self-reported display label and grants nothing.',
    '  A watch timeout only ends observation; it does not stop the App-owned run.',
    '  audit level changes the connected source Host default for new runs; restart resets it to startup configuration. Packaged builds never provide audit.',
    '  Source CLI connects only to its own checkout; doctor reports its directory, branch and current default audit level.',
    '  Every --*-json option has a --*-file PATH form that reads UTF-8 JSON. Use the file form in Windows PowerShell, which strips the double quotes inside inline JSON.',
    '',
    'tools call options:',
    '  --conversation ID           Run in this conversation; it keeps its own project.',
    '  --project ID                Reuse your recent CLI tool conversation in this project, or start one.',
    '  --new-session               With --project, always start a new conversation (cannot combine with --conversation).',
    '  --args-json JSON            The tool arguments object (default {}; mutually exclusive with --args-file).',
    '  --args-file PATH            Read the tool arguments object from a UTF-8 JSON file.',
    '  --input-file PATH           plugin_cli only: send a local UTF-8 file as conversation:/inputs/<file name>.',
    '                              Mutually exclusive with input_files in args; printed input_files show name and bytes, not text.',
    '  --omit-args                 Omit arguments from printed results, including command argv. The conversation keeps them.',
    '                              For plugin_cli and core_cli, read stdout or error in the payload when content repeats it.',
    '  --interval MS               How often to check for the result (default 250).',
    '  --timeout MS                How long to wait for the result (default 60000); other calls keep running after it.',
    '  --executor NAME             Caller label shown in the conversation (defaults to auto-detected Claude Code / Codex).',
    '',
    formatLinnyaCommandOverview('terminal'),
    '',
  ].join('\n');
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
      io.write(linnyaCliUsage());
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
    if (invocation.kind === 'tool-call') {
      const result = await executeToolCall({
        client,
        request: invocation.request,
        intervalMs: invocation.intervalMs,
        timeoutMs: invocation.timeoutMs,
        now: options.now,
        sleep: options.sleep,
      });
      const outputResult = { ...result, tool: printedToolMessage(result.tool, invocation.omitArgs) };
      const output = serialize(outputResult, invocation.pretty);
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

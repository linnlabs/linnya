import { AGENT_SKILL_TARGETS } from '@app/schemas/agent-skill';
import { formatSharedCommandHelp } from '@app/schemas/linnya-command-usage';
import {
  formatLinnyaCommandOverview,
  isTerminalLinnyaCommand,
  type SharedLinnyaCommandName,
  type TerminalLinnyaCommandName,
} from '@app/schemas/linnya-commands';

/** 终端自己执行的命令各自的用法。规则写在它所属的命令下，总帮助只列有哪些命令；少写一条是类型错误。 */
const TERMINAL_COMMAND_USAGE: Readonly<Record<TerminalLinnyaCommandName, string>> = {
  doctor: `linnya doctor
  Checks the CLI build, the App connection, the protocol and the capabilities. It changes nothing.
  A CLI run from source connects only to its own checkout; the report names that directory, its branch and the current audit level.`,

  'agent-setup': `linnya agent-setup skill
  Prints the Linnya skill for external agents as Markdown. Save it as your own skill or rule.
linnya agent-setup install --agent ${AGENT_SKILL_TARGETS.map(target => target.id).join('|')} [--scope global|project]
  Creates the skill, or updates a copy that Linnya installed and nobody edited. An edited copy is kept (outcome kept_modified).
Both work while the App is closed.`,

  runtime: `linnya runtime start [--workspace PATH] [--api-port PORT] [--qdrant-port PORT] [--allow-external-approval]
  Runs Linnya from source without the desktop window, until you stop this process.
  --allow-external-approval lets callers outside Linnya approve shell commands in this Runtime. Without it only the user can.`,

  projects: `linnya projects [list]
linnya projects get <project-id>
linnya projects create <name> [--description TEXT]
linnya projects update <project-id> [--name NAME] [--description TEXT]
  Give at least one of the two. --description="" clears the description.
linnya projects delete <project-id> --yes
  Deletes an empty ordinary project. Anything linked to the project, deleted history included, blocks this, and there is no --force.
  Only the user can delete such a project, in the desktop App. Do not clear its content to make the deletion work.
Creating or updating a project does not change which project the desktop App shows.`,

  models: `linnya models
  Lists the ids for send --model and --image-model, and whether each model can be used now.`,

  send: `linnya send <message> --project ID [--conversation ID] [--agent ID] [--model ID] [--image-model ID] [--reasoning LEVEL] [--executor NAME]
  --project       always required; linnya projects lists the ids. With --conversation it must be the project of that conversation.
  --conversation  continue this conversation. Its Agent stays the same unless you give --agent.
  --agent research_v1 starts a research run. To fix its scope, add --research-scope-json JSON or --research-scope-file PATH
                  with question, reader, task_type, materials and, if needed, time_range.
  --executor      the name Linnya shows for you, up to 40 characters. Claude Code and Codex are recognised on their own. It grants nothing.
Keep receipt.conversation_id and receipt.run_id from the answer. Then watch the run and read its answer:
  linnya status <conversation-id> --run <run-id> --watch
  linnya result <conversation-id> --run <run-id>`,

  status: `linnya status <conversation-id> [--run ID] [--watch] [--interval MS] [--timeout MS]
  --watch writes one JSON line for each change. It returns when the run has ended, is paused, asks the user something
  or waits for the approval of a shell command (command_approvals with awaiting_reply). It never approves anything.
  When only the user may approve the command, it exits 9 with approval_requires_user: tell the user and stop. Do not poll.
  A timeout (default one hour) ends the watching, not the run.`,

  result: `linnya result <conversation-id> [--run ID]
  The final answer of that run, or of the latest finished one.`,

  respond: `linnya respond <conversation-id> --interaction ID RESPONSE [--project ID]
RESPONSE is one of:
  --approve | --skip
  --submit-json JSON | --submit-file PATH
  --modify-json JSON | --modify-file PATH
Answers a question the agent asked; linnya status shows the question and its interaction id.
The approval of a shell command is something else: see linnya approvals --help.`,

  approvals: `linnya approvals <conversation-id> --run ID
  Lists the shell commands that this run and the runs it started are waiting to have approved.
  external_approval.permitted tells whether you may allow them. By default only the user can.`,

  'approval-reply': `linnya approval-reply <conversation-id> --run ACTUAL_RUN_ID --request ID --choice deny [--reason TEXT]
linnya approval-reply <conversation-id> --run ACTUAL_RUN_ID --request ID --choice allow_once|allow_for_conversation
  Take the run (agent_run_id) and the request id from linnya approvals.
  deny always works, and the agent that proposed the command receives the reason.
  Allow only what the user agreed to. When external_approval.permitted is false, allowing fails with approval_requires_user (exit 9):
  tell the user what the message says instead of trying again.`,

  resume: `linnya resume <conversation-id> --run ID [--timeout MS]
  Continues a run that is paused and settled. When a run waits for the user's answer (awaiting_user), use linnya respond.`,

  stop: `linnya stop <conversation-id> [--run ID] [--reason TEXT] [--timeout MS]
  Stops a run and waits until its tools have ended and everything is saved (default 60000). With --run it is safe to repeat.`,

  list: `linnya list [--project ID] [--search TEXT] [--limit N] [--cursor CURSOR]
  Without --project it lists only the conversations that belong to no project, not all of them.`,

  messages: `linnya messages <conversation-id> [--before N | --after N] [--limit N]
  The latest messages, 80 by default. N is the sort_seq of a message.`,

  tools: `linnya tools list
linnya tools describe <tool-name>
  The tools are the same in every project, so --project changes nothing here.
linnya tools call <tool-name> (--project ID [--new-session] | --conversation ID) [OPTIONS]
  Prints one JSON value; the result of the tool is under tool.payload.
  --args-json JSON   the arguments, as one JSON object (default {})
  --args-file PATH   the same, from a UTF-8 file. Use it in Windows PowerShell, which strips the double quotes inside inline JSON
  --omit-args        leave the arguments out of the printed result, for example the whole text of a file you wrote
  --new-session, --executor, --timeout, --interval and --pretty work as in linnya --help
  When read_file shortens a file, continue with tool_output_read in the same conversation, with the blob_id and the character offset it gave.
linnya tools web on|off|status
  Turns the web tools on until the App is restarted. While they are off, tool_output_read continues only what read_file returned.
Commands such as linnya history or linnya base run directly, without tools call.`,

  skills: `linnya skills list
linnya skills read NAME [PATH]
  The guides Linnya's own agents follow. Read the one for a document type before you write that type.
linnya skills validate DIRECTORY
linnya skills install|update NAME --from DIRECTORY
linnya skills remove NAME
linnya skills write NAME [PATH] --from FILE [--create]
linnya skills edit NAME [PATH] --old TEXT --new TEXT
  PATH defaults to SKILL.md.
linnya skills delete_file NAME PATH`,

  audit: `linnya audit <conversation-id> [--run ID]
linnya audit level [off|behavior|response|stream]
  The level applies to new runs of the App you are connected to, until it is restarted. Only source builds have an audit.`,
};

/** 在 Linnya 里执行的命令，写错的是终端自己的选项时附上；命令自己的写法由 Host 说明。 */
export const HOST_COMMAND_FORM = 'Usage:\n  linnya <command> [arguments] (--project ID [--new-session] | --conversation ID) '
  + '[--executor NAME] [--timeout MS] [--interval MS] [--pretty]';

/** 参数写错时附在报错后面的正确写法。说得出是哪个子命令时只列它那一种，不把整段帮助倒出来。 */
export function formatTerminalCommandForms(command: TerminalLinnyaCommandName, args: readonly string[]): string {
  const forms = TERMINAL_COMMAND_USAGE[command].split('\n').filter(line => line.startsWith('linnya '));
  // 第三个词是子命令，可能写成 [list] 或 install|update；写成 <conversation-id> 的不是子命令，配不上就全列。
  const named = forms.filter(form => (form.split(' ')[2] ?? '').replace(/[[\]]/gu, '').split('|').includes(args[0]));
  return ['Usage:', ...(named.length ? named : forms).map(form => `  ${form}`)].join('\n');
}

/** 共用命令和插件命令的帮助与对话里的相同，只在后面补上终端多出来的部分。 */
export const TERMINAL_HELP_NOTE = 'From a terminal, also give --project <id>; linnya projects lists the ids. '
  + 'linnya --help has the other terminal options and the exit codes.';

export function formatCliCommandHelp(command: TerminalLinnyaCommandName | SharedLinnyaCommandName): string {
  return isTerminalLinnyaCommand(command)
    ? `Usage:\n${TERMINAL_COMMAND_USAGE[command]}\n`
    : `${formatSharedCommandHelp(command, 'terminal')}\n\n${TERMINAL_HELP_NOTE}\n`;
}

export function formatCliHelp(): string {
  return `Linnya from a terminal

Usage:
  linnya <command> [arguments]
  linnya <command> --help      explains that command
  linnya --version

${formatLinnyaCommandOverview('terminal')}

Options of project and plugin commands:
  --project <id> | --conversation <id>   one is required; linnya projects lists the projects
  --new-session                          with --project, start a new conversation instead of continuing your recent one
  --executor <name>                      the name Linnya shows for you; Claude Code and Codex are recognised on their own
  --timeout <ms>, --interval <ms>        how long to wait for the result (default 60000) and how often to check (default 250)
  --pretty                               indent the JSON output; other commands take it too
  When a command reads a file, give its path on this computer.

Output:
  The result goes to stdout. stderr adds the path on this computer for a conversation:/ file in it,
  and the id of the conversation when the command started a new one.
  When something fails, stdout is empty and stderr says why: in the words of a project or plugin command,
  or as one JSON value with error.code and error.message.
  Exit codes: 0 done, 2 wrong arguments, 3 Linnya cannot be reached, 6 not done (such as not found, or changed meanwhile),
  7 not available here, 8 an error inside Linnya, 9 only the user can do it.

Two ways to work:
  Write it yourself, without a Linnya model. Read the guide for the document type first (linnya skills list, linnya skills read <name>).
  Text documents and slide sources are written with linnya tools call write_file and edit_file; tables, canvases and
  the checking, rendering and export of slides have plugin commands.
  Or give the task to a Linnya agent with linnya send, and follow it with linnya status --watch.
`;
}

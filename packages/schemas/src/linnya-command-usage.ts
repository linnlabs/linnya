/**
 * 外部终端与对话 Shell 都能直接运行的 `linnya` 命令的用法文本。
 *
 * 外部命令行没连上 App 时也要能给出帮助，所以文本放在两处都读得到的公共包里，不各抄一份。
 * 参数解析与执行只在 Core CLI 一处；改参数时同时改这里。
 */
import type { LinnyaCommandEnvironment, SharedLinnyaCommandName } from './linnya-commands';

export const HISTORY_USAGE = `Usage:
  linnya history <workspace:/path> [--limit <1..200>] [--json]`;

export const DIFF_USAGE = `Usage:
  linnya diff <workspace:/path> [--from <order|versionId|current|prev|previous>] [--to <order|versionId|current>] [--mode normalized|raw | --raw] [--line-endings normalize|preserve] [--context <0..20>] [--out] [--json]
  prev or previous selects the retained version immediately before --to. --to defaults to current.`;

export const RESTORE_USAGE = `Usage:
  linnya restore <workspace:/path> --to <order> --yes [--json]
  Check history first. Restore a retained earlier version as a new current version.
  Confirm only at the user's request. This replaces current content and clears failed drafts.
  Resolve pending text edits in the app first. Versions outside the latest five may be pruned.`;

export const SCHEDULES_USAGE = `Usage (scheduled tasks of one project; every command prints one JSON value):
  linnya schedules list                            tasks with state, next run and last result
  linnya schedules show <id>                       one task in full
  linnya schedules runs <id> [--limit <1..100>]    runs, newest first: status, reason, exit code, error text, receipts from tables
  linnya schedules folder                          the folder for this project's scripts
  linnya schedules create --name <name> TIME WORK [OPTIONS]
  linnya schedules update <id> [--revision <number>] [--name <name>] [TIME] [WORK] [OPTIONS]
  linnya schedules pause <id> | resume <id>
  linnya schedules run-now <id>                    start one run now, also when the task is paused

TIME, one of (local time):
  --once 2027-01-01T09:00
  --cron "0 9 * * *"     five fields; "*/30 * * * *" is every 30 minutes, "30 8 * * 1-5" is weekdays at 08:30
  --schedule <json>      such as {"kind":"daily","time":"09:00"}; shells may strip its inner quotes (Windows PowerShell does), so prefer --once or --cron
  Shortest interval: five minutes for a script or program, one hour for an Agent.

WORK, one of:
  --entry <script> [--cwd <directory>] [--arg=<value> ...] [--timeout-seconds <1..600>]
                         a Node.js script, run with the Node.js that Linnya ships; uses no model
  --program <absolute path> [--entry <file>] [--cwd <directory>] [--arg=<value> ...] [--timeout-seconds <1..600>]
                         another program on this computer
  --prompt <instructions> [--agent default|research] [--model <model id>|default]
                         an Agent working in a conversation of its own, with the user's model
  Prefer a script when the steps are the same every time: its runs cost the user nothing. Use an Agent when each run needs judgement or writing.
  On update, --entry, --cwd, --arg and --timeout-seconds change only what you name (--arg replaces every argument), and --program replaces the whole command.

OPTIONS:
  --permission read_only|standard|full_access     default: the level of this conversation
  --missed-policy run_latest|skip                 times missed while Linnya was closed; default run_latest`;

/** 谁能做什么因入口而异：对话里的 Agent 由用户当场批准，外部调用方建好后等用户在界面启用。 */
const SCHEDULES_RULES: Readonly<Record<LinnyaCommandEnvironment, string>> = {
  agent_shell: `Rules
  At Standard permission, create, update, resume and run-now each ask the user once.
  Only the user can delete a task or raise it above this conversation's level, in the Scheduled tasks view. To stop a task, pause it.
  State awaiting_enable means a caller outside Linnya created the task or changed what it runs, and the user has not turned it on since. Resume it only when the user agrees.
  A scheduled run cannot create, change or start scheduled tasks.`,
  terminal: `Rules for callers outside Linnya
  The user turns tasks on, not you. A task you create is off. Changing what a task runs turns it off: the script, program, arguments, directory or time limit, the instructions, Agent or model, or a higher permission. Tell the user to turn it on under Scheduled tasks (定时任务) in Linnya, then stop. Do not retry or poll.
  Once it is on, start it with run-now and read the outcome with runs. Editing the script file itself needs no new confirmation, so fix a script in place.
  A new name, a new time and pause apply at once, except that a one-time task that already ran waits for the user again when you give it a new time. You cannot resume or delete a task, and standard is the highest permission you can use.`,
};

const SCHEDULES_SCRIPT_GUIDE = `Writing a script
  Keep the script and everything it needs in the folder that linnya schedules folder prints, never in a conversation or temporary folder. --cwd is relative to that folder and defaults to it; --entry is relative to --cwd.
  One run fetches one complete batch, handles it, delivers it and exits. No questions, background processes or timers of its own: Linnya repeats it.
  Before delivering, check the period, units, required fields and the last page. A source that says it has nothing new is a success. Incomplete input is a failure: exit with a nonzero code and one sentence on stderr, which the user sees with the run.
  Try normal, repeated, empty and incomplete input before the user relies on it.
  To deliver into a Linnya document such as a table, first read the guide for that document type. Only a receipt in runs proves what was written. What a script prints is not kept, except the end of stderr when it fails. When a delivery is unconfirmed, check that batch before sending anything again.
  Keep secrets out of the source, the arguments and the output.`;

const USAGE: Readonly<Record<SharedLinnyaCommandName, string>> = {
  history: HISTORY_USAGE, diff: DIFF_USAGE, restore: RESTORE_USAGE, schedules: SCHEDULES_USAGE,
};

/** 外部终端入口自己的选项和退出码，每条共用命令都一样。 */
const TERMINAL_OPTIONS = `From a terminal, every command also takes:
  --project <id> | --conversation <id>   one is required; linnya projects lists the projects
  --new-session                          with --project, start a new conversation instead of continuing your recent one
  --executor <name>                      the name Linnya shows for you; Claude Code and Codex are recognised on their own
  --timeout <ms>, --interval <ms>        how long to wait for the result (default 60000) and how often to check (default 250)
  --pretty                               indent the JSON output
Errors are one JSON value on stderr. Exit codes: 0 done, 2 wrong arguments, 3 Linnya cannot be reached, 6 refused (such as not found, or changed meanwhile), 9 only the user can do it; for any other, read error.code.`;

/** 一条共用命令的完整帮助；`environment` 决定附上哪一边的选项和规则。 */
export function formatSharedCommandHelp(command: SharedLinnyaCommandName, environment: LinnyaCommandEnvironment): string {
  return [
    USAGE[command],
    ...(environment === 'terminal' ? [TERMINAL_OPTIONS] : []),
    ...(command === 'schedules' ? [SCHEDULES_RULES[environment], SCHEDULES_SCRIPT_GUIDE] : []),
  ].join('\n\n');
}

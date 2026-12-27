import type Database from 'better-sqlite3';
import type { BackendPluginCliContribution } from '@linnya/plugin-host-contract/backend';
import { customAgentNameKey } from '@app/schemas/custom-agents';
import type { CustomAgents } from 'src/domains/custom-agents';
import { customAgentDefinitionId, parseCustomAgentDefinitionId } from '../../../agent-registry/userAgentIdentity';
import { AgentsCommandInputError, findAgentByReference } from './resolveAgentsCommandInput';
import type { LinnyaCommandEnvironment } from '@app/schemas/linnya-commands';
import { formatSharedCommandHelp, SCHEDULES_USAGE } from '@app/schemas/linnya-command-usage';
import { ScheduledAgentTaskInputSchema, ScheduledCommandTaskInputSchema, ScheduledTaskUpdateRequestSchema } from '@app/schemas/scheduled-tasks';
import { readStoredRunActor } from 'src/domains/action-ledger';
import { SqliteRunDescriptorStore } from 'src/app-hosts/linnya/adapters/persistence/run-descriptors';
import { createTaskChangeActor, ScheduledTaskPermissionError, type ScheduledTasks, type TaskChangeActor } from '../../scheduled-tasks';
import { applyCommandPatch, isSchedulesCommand, parseSchedulesCommand, SCHEDULES_COMMANDS } from '../functions/parseSchedulesCommand';
import { createSchedulesReport, describeSchedulesIssues } from '../functions/formatSchedules';

const READ = {
  internalDataAccess: 'required', conversationFiles: 'none', externalFiles: 'denied',
  network: 'denied', guiControl: 'denied', localIpcControl: 'denied',
} as const;
const WRITE = { ...READ, internalDataAccess: 'write' } as const;

const SELF_WRITE = 'scheduled_run_write_forbidden: A scheduled run and its child runs cannot create, change, pause, resume, or start scheduled tasks.';
const DELETE = 'user_only: Only the user can delete a scheduled task, in the Scheduled tasks view of Linnya. To stop it, use linnya schedules pause <id>.';
const FOLDER_MISSING = 'The local folder of this project cannot be opened. Ask the user to choose it again by editing the project in Linnya.';
const fail = (stderr: string, exitCode = 2) => ({ exitCode, stdout: '', stderr: `${stderr}\n` });
/** 参数写错时只说错在哪；整份用法很长，要看的人自己再取。 */
const failArguments = (message: string) => ({ status: 'completed', result: fail(`${message}\nSee linnya schedules --help.`) }) as const;

function resolveScheduleAgent(service: CustomAgents | undefined, reference: string): string {
  if (reference === 'default' || reference === 'research' || !service) return reference;
  try {
    return customAgentDefinitionId(findAgentByReference(service, reference).id);
  } catch (error) {
    if (!(error instanceof AgentsCommandInputError)) throw error;
    const key = customAgentNameKey(reference);
    const deleted = service.listRecentlyDeleted().find(agent =>
      agent.id === reference || customAgentDefinitionId(agent.id) === reference || customAgentNameKey(agent.definition.name) === key);
    const names = ['default', 'research', ...service.list({ scope: 'all' }).map(agent => agent.definition.name)].join(', ');
    throw new AgentsCommandInputError(`${deleted
      ? `agent_unavailable Agent "${deleted.definition.name}" was deleted.` : error.message}\nAvailable agents: ${names}`);
  }
}

function customAgentName(service: CustomAgents | undefined, agent: string): string | undefined {
  const agentId = parseCustomAgentDefinitionId(agent);
  if (!service || agentId === undefined) return undefined;
  const current = service.read(agentId);
  if (current.status === 'purged') return current.agent.name;
  return current.status === 'not_found' ? undefined : current.agent.definition.name;
}

/** 谁在改：来源对话的根运行，加上命令从哪个入口进来。返回文字表示不能改。 */
async function readChangeActor(
  db: Database.Database,
  environment: LinnyaCommandEnvironment,
  { agentRunId, conversationId }: { readonly agentRunId?: string; readonly conversationId?: string },
): Promise<TaskChangeActor | string> {
  if (!agentRunId || !conversationId) return 'Scheduled task changes require an admitted conversation run.';
  const origin = readStoredRunActor(db, agentRunId, conversationId);
  const descriptor = origin ? await new SqliteRunDescriptorStore(db).load(origin.rootRunId) : null;
  if (!descriptor || descriptor.conversationId !== conversationId) return 'The originating run could not be verified.';
  if (descriptor.options?.scheduled_run) return SELF_WRITE;
  if (descriptor.commandPermission.status !== 'available') return 'Conversation permissions are unavailable.';
  return createTaskChangeActor({
    conversationId,
    rootRunId: descriptor.runId,
    permission: descriptor.commandPermission.snapshot.permission_level,
    external: environment === 'terminal',
  });
}

export function prepareSchedulesCli({ db, argv, environment, readTasks, readCustomAgents }: {
  readonly readCustomAgents?: () => CustomAgents | undefined;
  readonly db: Database.Database;
  readonly argv: readonly string[];
  readonly environment: LinnyaCommandEnvironment;
  readonly readTasks?: () => ScheduledTasks | undefined;
}): ReturnType<BackendPluginCliContribution['prepare']> {
  const [command, ...args] = argv;
  if (command === 'help' || argv.includes('--help')) {
    return { status: 'completed', result: { exitCode: 0, stdout: `${formatSharedCommandHelp('schedules', environment)}\n`, stderr: '' } };
  }
  if (command === 'delete') return { status: 'completed', result: fail(DELETE, 77) };
  if (command === undefined) return { status: 'completed', result: fail(SCHEDULES_USAGE) };
  if (!isSchedulesCommand(command)) return failArguments(`Unknown command "${command}". Use one of: ${SCHEDULES_COMMANDS.join(', ')}.`);
  let parsed: ReturnType<typeof parseSchedulesCommand>;
  try {
    parsed = parseSchedulesCommand(command, args);
  } catch (error) {
    return failArguments(error instanceof Error ? error.message : 'Invalid arguments.');
  }
  const { taskId, expectedRevision, runsLimit, fields } = parsed;
  return { status: 'ready', plan: {
    access: command === 'list' || command === 'show' || command === 'runs' ? READ : WRITE,
    async execute({ conversationId, agentRunId, projectId, signal }) {
      signal.throwIfAborted();
      const tasks = readTasks?.();
      const customAgents = readCustomAgents?.();
      if (!tasks) return fail('Scheduled tasks are unavailable.', 69);
      if (!projectId) return fail('This conversation has no project.');
      const report = createSchedulesReport(tasks, environment, agent => customAgentName(customAgents, agent));
      if (command === 'list') return report.list(await tasks.list(projectId));
      if (command === 'folder') {
        const folder = await tasks.scriptFolder(projectId);
        return folder ? report.folder(folder) : fail(FOLDER_MISSING, 1);
      }

      const found = command === 'create' ? undefined : await tasks.show(taskId, projectId);
      if (found && !found.ok) return fail(`${found.code}: ${found.message}`, 1);
      const existing = found?.task;
      if (existing && command === 'show') return report.task(existing);
      if (existing && command === 'runs') return report.runs(await tasks.runs(taskId, runsLimit));

      const actor = await readChangeActor(db, environment, { agentRunId, conversationId });
      if (typeof actor === 'string') return fail(actor, 77);
      const work = parsed.command && { command: applyCommandPatch(existing?.command, parsed.command) };
      try {
        const requestedFields = typeof fields.agent === 'string'
          ? { ...fields, agent: resolveScheduleAgent(customAgents, fields.agent) } : fields;
        let changed;
        if (existing && command !== 'update') {
          changed = command === 'run-now' ? await tasks.runNow(taskId, projectId, actor)
            : await tasks.setEnabled(taskId, command === 'resume', actor, projectId);
        } else if (existing) {
          const input = ScheduledTaskUpdateRequestSchema.safeParse({ ...requestedFields, ...work, task_id: taskId, expected_revision: expectedRevision ?? existing.revision });
          if (!input.success) return fail(describeSchedulesIssues(input.error, parsed.timeOption));
          changed = await tasks.update(input.data, actor, projectId);
        } else {
          const input = (work ? ScheduledCommandTaskInputSchema : ScheduledAgentTaskInputSchema).safeParse({
            missed_policy: 'run_latest', permission_level: actor.permission, ...(work ?? { agent: 'default', model_config_id: null }),
            ...requestedFields, project_id: projectId });
          if (!input.success) return fail(describeSchedulesIssues(input.error, parsed.timeOption));
          changed = await tasks.create(input.data, actor);
        }
        if (!changed.ok) return fail(`${changed.code}: ${changed.message}`, 1);
        return command === 'run-now' ? report.started(changed.task) : report.changed(changed.task);
      } catch (error) {
        if (error instanceof ScheduledTaskPermissionError) return fail(error.message, 77);
        if (error instanceof AgentsCommandInputError) return fail(error.message, 1);
        throw error;
      }
    },
  } };
}

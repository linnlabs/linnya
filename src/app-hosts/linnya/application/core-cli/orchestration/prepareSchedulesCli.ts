import type Database from 'better-sqlite3';
import type { BackendPluginCliContribution } from '@linnya/plugin-host-contract/backend';
import { customAgentNameKey } from '@app/schemas/custom-agents';
import { ScheduledTaskCreateRequestSchema, ScheduledTaskUpdateRequestSchema, type ScheduledTask } from '@app/schemas/scheduled-tasks';
import type { CustomAgents } from 'src/domains/custom-agents';
import { readStoredRunActor } from 'src/domains/action-ledger';
import { SqliteRunDescriptorStore } from 'src/app-hosts/linnya/adapters/persistence/run-descriptors';
import { customAgentDefinitionId, parseCustomAgentDefinitionId } from '../../../agent-registry/userAgentIdentity';
import { ScheduledTaskPermissionError, type ScheduledTasks } from '../../scheduled-tasks';
import { isSchedulesCommand, parseSchedulesCommand } from '../functions/parseSchedulesCommand';
import { AgentsCommandInputError, findAgentByReference } from './resolveAgentsCommandInput';

export const SCHEDULES_USAGE = `linnya schedules list | show <id>
linnya schedules create --name <name> --prompt <instructions> (--once <YYYY-MM-DDTHH:MM> | --cron <five-field-expression> | --schedule <json>) [--agent default|research|<custom-agent-name-or-id>] [--model <model-id>|default] [--missed-policy run_latest|skip] [--permission read_only|standard|full_access]
linnya schedules update <id> [--revision <number>] [--name ...] [--prompt ...] [--once ... | --cron ... | --schedule ...] [--agent ...] [--model ...] [--missed-policy ...] [--permission ...]
linnya schedules pause <id> | resume <id> | run-now <id>
One time: --once 2027-01-01T09:00. Recurring: --cron "0 9 * * *" (every day at 09:00) or --cron "30 8 * * 1-5" (weekdays at 08:30). Both work unchanged in PowerShell and POSIX shells.
--schedule takes JSON such as {"kind":"daily","time":"09:00"}; shells may strip its inner double quotes (Windows PowerShell does), so prefer --once or --cron.
Agent: default, research, or a custom agent name or id; a custom agent's fixed model overrides the task model. Schedules use local time with at least one hour between runs. The project comes from this conversation. Default model: Settings. Default permission: this conversation. Use the Scheduled Tasks view to delete a task or set a higher permission level.`;

const ACCESS = { conversationFiles: 'none', externalFiles: 'denied', network: 'denied', guiControl: 'denied', localIpcControl: 'denied' } as const;
const SELF_WRITE = 'scheduled_run_write_forbidden: A scheduled run and its child runs cannot create, change, pause, resume, or start scheduled tasks.';
const FULL_ACCESS = 'Tell the user in your final response that this task runs unattended with Full Access and may perform high-risk operations without prompting.';
const fail = (stderr: string, exitCode = 2) => ({ exitCode, stdout: '', stderr: `${stderr}\n` });
const result = (value: unknown) => ({ exitCode: 0, stdout: `${JSON.stringify(value)}\n`, stderr: '' });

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

function summarize(task: ScheduledTask, customAgents?: CustomAgents) {
  const { id, name, state, schedule, agent, permission_level, model_config_id, next_run_at, revision } = task;
  const agent_name = customAgentName(customAgents, agent);
  return { id, name, state, schedule, agent, ...(agent_name === undefined ? {} : { agent_name }),
    permission_level, model_config_id, next_run_at, revision };
}

export function prepareSchedulesCli(db: Database.Database, argv: string[], readTasks?: () => ScheduledTasks | undefined,
  readCustomAgents?: () => CustomAgents | undefined): ReturnType<BackendPluginCliContribution['prepare']> {
  const [command, ...args] = argv;
  if (command === '--help' || (args.length === 1 && args[0] === '--help')) {
    return { status: 'completed', result: { exitCode: 0, stdout: `${SCHEDULES_USAGE}\n`, stderr: '' } };
  }
  if (!isSchedulesCommand(command)) return { status: 'completed', result: fail(SCHEDULES_USAGE) };

  const write = command !== 'list' && command !== 'show';
  let parsed: ReturnType<typeof parseSchedulesCommand>;
  try {
    parsed = parseSchedulesCommand(command, args);
  } catch (error) {
    return { status: 'completed', result: fail(`${error instanceof Error ? error.message : 'Invalid arguments'}\n${SCHEDULES_USAGE}`) };
  }
  const { taskId, expectedRevision, fields } = parsed;
  return { status: 'ready', plan: {
    access: { ...ACCESS, internalDataAccess: write ? 'write' : 'required' },
    async execute({ conversationId, agentRunId, projectId, signal }) {
      signal.throwIfAborted();
      const tasks = readTasks?.();
      const customAgents = readCustomAgents?.();
      if (!tasks) return fail('Scheduled tasks are unavailable.', 69);
      if (!projectId) return fail('This conversation has no project.');
      if (command === 'list') return result((await tasks.list(projectId)).tasks.map(task => summarize(task, customAgents)));
      if (command === 'show') {
        const task = await tasks.show(taskId, projectId);
        if (!task.ok) return fail(task.message, 1);
        const agent_name = customAgentName(customAgents, task.task.agent);
        return result(agent_name === undefined ? task.task : { ...task.task, agent_name });
      }
      if (!agentRunId || !conversationId) return fail('Scheduled task changes require an admitted conversation run.', 77);
      const origin = readStoredRunActor(db, agentRunId, conversationId);
      const descriptor = origin ? await new SqliteRunDescriptorStore(db).load(origin.rootRunId) : null;
      if (!descriptor || descriptor.conversationId !== conversationId) return fail('The originating run could not be verified.', 77);
      if (descriptor.options?.scheduled_run) return fail(SELF_WRITE, 77);
      if (descriptor.commandPermission.status !== 'available') return fail('Conversation permissions are unavailable.', 77);
      const permission = descriptor.commandPermission.snapshot.permission_level;
      const actor = { conversationId, rootRunId: descriptor.runId, permission };
      const existing = command === 'create' ? null : await tasks.show(taskId, projectId);
      if (existing && !existing.ok) return fail(existing.message, 1);
      const requested = fields.permission_level ?? existing?.task.permission_level ?? permission;
      try {
        const requestedFields = typeof fields.agent === 'string'
          ? { ...fields, agent: resolveScheduleAgent(customAgents, fields.agent) } : fields;
        let changed;
        if (command === 'create') {
          const input = ScheduledTaskCreateRequestSchema.safeParse({ agent: 'default', model_config_id: null, missed_policy: 'run_latest',
            ...requestedFields, project_id: projectId, permission_level: requested });
          if (!input.success) return fail(input.error.message);
          changed = await tasks.create(input.data, actor);
        } else if (command === 'update' && existing?.ok) {
          const input = ScheduledTaskUpdateRequestSchema.safeParse({ ...requestedFields, task_id: taskId, expected_revision: expectedRevision ?? existing.task.revision });
          if (!input.success) return fail(input.error.message);
          changed = await tasks.update(input.data, actor, projectId);
        } else if (existing?.ok) {
          changed = command === 'run-now' ? await tasks.runNow(taskId, projectId, actor)
            : await tasks.setEnabled(taskId, command === 'resume', actor, projectId);
        } else {
          return fail('Scheduled task not found.', 1);
        }
        if (!changed.ok) return fail(`${changed.code}: ${changed.message}`, 1);
        return result({ ...summarize(changed.task, customAgents), ...(changed.task.permission_level === 'full_access' ? { warning: FULL_ACCESS } : {}) });
      } catch (error) {
        if (error instanceof ScheduledTaskPermissionError) return fail(error.message, 77);
        if (error instanceof AgentsCommandInputError) return fail(error.message, 1);
        throw error;
      }
    },
  } };
}

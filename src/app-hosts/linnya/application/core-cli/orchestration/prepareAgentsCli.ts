import type Database from 'better-sqlite3';
import type {
  BackendPluginCliExecutionContext,
  BackendPluginCliPreparation,
  BackendPluginCliResult,
} from '@linnya/plugin-host-contract/backend';
import {
  CustomAgentDefinitionSchema,
  defaultCustomAgentColor,
  defaultCustomAgentIcon,
  type CustomAgentDefinition,
} from '@app/schemas/custom-agents';
import { changedCustomAgentFields, type CustomAgents } from 'src/domains/custom-agents';
import { authorizeAgentChange } from '../../custom-agents';
import type { UserCustomizations } from '../../user-customizations';
import { mergeAgentColorChanges } from '../functions/agentColors';
import { AGENTS_USAGE, parseAgentsCommand, type AgentsCommand } from '../functions/parseAgentsCommand';
import { formatAgentFailure, formatAgentList, formatAgentShow } from '../functions/formatAgents';
import {
  AgentsCommandInputError,
  findAgentByReference,
  requireColorOptionsApply,
  resolveAgentChanges,
} from './resolveAgentsCommandInput';

type AgentsWriteCommand = Extract<AgentsCommand, { kind: 'create' | 'update' }>;
type AgentsReadCommand = Extract<AgentsCommand, { kind: 'list' | 'show' }>;

const NO_OUTSIDE_ACCESS = {
  externalFiles: 'denied', network: 'denied', guiControl: 'denied', localIpcControl: 'denied',
} as const;

const failed = (exitCode: number, stderr: string): BackendPluginCliResult => ({ exitCode, stdout: '', stderr: `${stderr.trimEnd()}\n` });
const succeeded = (stdout: string): BackendPluginCliResult => ({ exitCode: 0, stdout, stderr: '' });

function readProjectNames(db: Database.Database, projectIds: readonly string[]): ReadonlyMap<string, string> {
  const rows = db.prepare<[string], { id: string; name: string }>(
    'SELECT id, name FROM projects WHERE id IN (SELECT value FROM json_each(?))',
  ).all(JSON.stringify(projectIds));
  return new Map(rows.map(row => [row.id, row.name]));
}

function executeRead(
  db: Database.Database,
  service: CustomAgents,
  command: AgentsReadCommand,
  projectId: string | undefined,
): BackendPluginCliResult {
  if (command.kind === 'show') {
    const agent = findAgentByReference(service, command.id);
    if (command.prompt) return succeeded(agent.definition.systemPrompt);
    return succeeded(formatAgentShow(agent, readProjectNames(db, agent.definition.projectIds), command.json));
  }
  const agents = command.all
    ? service.list({ scope: 'all' })
    : [
        ...(projectId ? service.list({ scope: 'this_project', projectId }) : []),
        ...service.list({ scope: 'unrestricted' }),
      ];
  return succeeded(formatAgentList(
    agents.map(agent => ({
      agent,
      otherProjects: agent.definition.projectIds.length > 0
        && (projectId === undefined || !agent.definition.projectIds.includes(projectId)),
    })),
    readProjectNames(db, agents.flatMap(agent => agent.definition.projectIds)),
    command.json,
  ));
}

function parseDefinition(candidate: unknown): CustomAgentDefinition {
  const parsed = CustomAgentDefinitionSchema.safeParse(candidate);
  if (parsed.success) return parsed.data;
  throw new AgentsCommandInputError(`invalid_definition ${parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
}

async function executeWrite(input: {
  readonly db: Database.Database;
  readonly conversationRoot: string;
  readonly command: AgentsWriteCommand;
  readonly context: BackendPluginCliExecutionContext;
  readonly customizations: UserCustomizations;
}): Promise<BackendPluginCliResult> {
  const { db, command, context } = input;
  const authorization = authorizeAgentChange(db, {
    conversationId: context.conversationId,
    agentRunId: context.agentRunId,
    externalSender: context.externalSender,
  });
  if (!authorization.ok) return failed(77, authorization.reason);
  const service = input.customizations.customAgents;
  const resolveChanges = () => resolveAgentChanges({
    conversationRoot: input.conversationRoot, currentProjectId: context.projectId,
    fields: command.fields, signal: context.signal,
  });
  // 不比较权限高低：Agent 上的权限只会把对话的权限往下收，建或改一个 Agent 不会放宽任何东西。
  if (command.kind === 'update') {
    const target = findAgentByReference(service, command.id);
    const color = mergeAgentColorChanges(target.definition.color, command.fields);
    const definition = parseDefinition({ ...target.definition, ...await resolveChanges(), color });
    requireColorOptionsApply(definition.icon, command.fields);
    const outcome = service.update({
      id: target.id, expectedVersion: command.version ?? target.version, definition, changedBy: authorization.actor,
    });
    if (outcome.status === 'failed') return failed(1, formatAgentFailure(outcome));
    const { id, version } = outcome.agent;
    return succeeded(`${JSON.stringify({ id, name: definition.name, version, changed: changedCustomAgentFields(target.definition, definition) })}\n`);
  }
  const changes = await resolveChanges();
  const color = mergeAgentColorChanges(
    defaultCustomAgentColor(service.list({ scope: 'all' }).map(agent => agent.definition.color)),
    command.fields,
  );
  const definition = parseDefinition({
    icon: defaultCustomAgentIcon(command.fields.name),
    color,
    skills: { mode: 'all' },
    model: { kind: 'inherit' },
    permissionCap: 'inherit',
    invocable: true,
    canDelegate: false,
    projectIds: context.projectId ? [context.projectId] : [],
    ...changes,
  });
  requireColorOptionsApply(definition.icon, command.fields);
  const outcome = service.create({ definition, changedBy: authorization.actor });
  if (outcome.status === 'failed') return failed(1, formatAgentFailure(outcome));
  const { id, version } = outcome.agent;
  return succeeded(`${JSON.stringify({ id, name: definition.name, version, created: true })}\n`);
}

/**
 * `linnya agents`：查看、新建和修改用户的 Agent。没有删除，删除只由用户在界面里做。
 * 名称、版本等业务规则归 custom-agents domain；谁能改归 authorizeAgentChange。
 */
export function prepareAgentsCli(input: {
  readonly db: Database.Database;
  readonly argv: readonly string[];
  readonly conversationRoot: string;
  readonly customizations: UserCustomizations;
}): BackendPluginCliPreparation {
  let command: AgentsCommand;
  try {
    command = parseAgentsCommand(input.argv);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Invalid arguments';
    return { status: 'completed', result: failed(2, `${reason}\n${AGENTS_USAGE}`) };
  }
  if (command.kind === 'help') return { status: 'completed', result: succeeded(`${AGENTS_USAGE}\n`) };
  const parsed = command;
  const isWrite = parsed.kind === 'create' || parsed.kind === 'update';
  return {
    status: 'ready',
    plan: {
      ...(isWrite && parsed.fields.promptFile !== undefined && {
        inputFiles: [{ option: '--prompt-file', path: parsed.fields.promptFile }],
      }),
      access: {
        ...NO_OUTSIDE_ACCESS,
        internalDataAccess: isWrite ? 'write' : 'required',
        conversationFiles: isWrite && parsed.fields.promptFile !== undefined ? 'read' : 'none',
      },
      execute: async context => {
        context.signal.throwIfAborted();
        try {
          return parsed.kind === 'create' || parsed.kind === 'update'
            ? await executeWrite({ ...input, command: parsed, context })
            : executeRead(input.db, input.customizations.customAgents, parsed, context.projectId);
        } catch (error) {
          if (error instanceof AgentsCommandInputError) return failed(1, error.message);
          throw error;
        }
      },
    },
  };
}

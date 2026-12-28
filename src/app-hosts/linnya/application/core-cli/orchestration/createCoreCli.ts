import { prepareInboxCli } from './prepareInboxCli';
import type { ProjectInbox } from '../../inbox';
import type { DelegationCommandPort } from '../../conversation-delegation';
import { prepareDelegationsCli } from './prepareDelegationsCli';
import type { SchemaCliExecution } from './executeSchemaCliWork';
import type Database from 'better-sqlite3';
import type { CoreCliContribution } from '../../plugin-cli-shell-bridge';
import type { BackendPluginCliPreparation } from '@linnya/plugin-host-contract/backend';
import { asksForLinnyaCommandHelp, describeLinnyaCommandElsewhere, findLinnyaCommand, formatLinnyaCommandOverview, type LinnyaCommandEnvironment } from '@app/schemas/linnya-commands';
import { CHANGES_USAGE } from '@app/schemas/linnya-command-usage';
import { createSqliteActionLedger } from 'src/domains/action-ledger';
import type { ForegroundMaskPort } from 'src/domains/image-processing';
import { readPersistedWorkspaceVfsNode } from 'src/features/workspace/vfs';
import {
  readConversationTranscript,
  queryProjectConversations,
} from '../../project-conversations';
import { readConversationActivity, type ConversationActivityPorts } from '../../conversation-activity';
import { formatConversationList, formatConversationTranscript } from '../functions/formatConversations';
import { formatDocumentChanges } from '../functions/formatDocumentChanges';
import { parseChangesCommand } from '../functions/parseChangesCommand';
import { CONVERSATIONS_USAGE, parseConversationsCommand, type ConversationsCommand } from '../functions/parseConversationsCommand';
import type { PhysicalFileReaderPort } from '../../file-read';
import type { ScheduledTasks } from '../../scheduled-tasks';
import type { ConversationDecisions } from '../../conversation-decisions';
import { createDecisionMaterialPinner } from '../../../adapters/conversation-decisions';
import { prepareDecisionsCli } from './prepareDecisionsCli';
import { readDecisionCaller } from './readOriginRun';
import type { UserCustomizations } from '../../user-customizations';
import { prepareAgentsCli } from './prepareAgentsCli';
import { prepareSchedulesCli } from './prepareSchedulesCli';
import type { WorkbenchBatches } from '../../workbench';
import { prepareNeedsCli } from './prepareNeedsCli';
import { prepareProgressCli } from './prepareProgressCli';
import { prepareImageCli } from './prepareImageCli';
import { prepareIconsCli } from './prepareIconsCli';
import { preparePaletteCli } from './preparePaletteCli';
import { prepareSemanticCli } from './prepareSemanticCli';
import { prepareDiffCli, prepareHistoryCli, prepareRestoreCli } from './prepareDocumentHistoryDiffCli';
import { prepareCommentsCli } from './prepareCommentsCli';

const INTERNAL_READ_ACCESS = {
  internalDataAccess: 'required', conversationFiles: 'none', externalFiles: 'denied',
  network: 'denied', guiControl: 'denied', localIpcControl: 'denied',
} as const;

function answer(exitCode: number, text: string): BackendPluginCliPreparation {
  const output = `${text}\n`;
  return { status: 'completed', result: exitCode === 0 ? { exitCode, stdout: output, stderr: '' } : { exitCode, stdout: '', stderr: output } };
}

/** 名字不在内建命令里，也不是正在运行的插件。没装、没启用、更新后等着重启的插件此时都没有登记，Host 分不出是哪一种。 */
function describeUnknownCommand(command: string, plugins: readonly string[]): string {
  return `Unknown command "${command}". Run linnya --help to see the commands. `
    + `If it is a plugin, it is not installed, not turned on, or waiting for Linnya to restart after an update. Plugins ready now: ${plugins.join(', ') || 'none'}.`;
}

/** 比命令入口晚创建的 owner：执行到那条命令时再取，这个进程没有它时为 undefined。 */
export interface CoreCliLateOwners {
  readonly inbox?: ProjectInbox;
  readonly environment: LinnyaCommandEnvironment;
  readonly listPluginCommands?: () => readonly string[];
  readonly schemaExecution?: SchemaCliExecution;
  readonly readScheduledTasks?: () => ScheduledTasks | undefined;
  readonly readBatches?: () => WorkbenchBatches | undefined;
  readonly readDecisions?: () => ConversationDecisions | undefined;
  readonly readDelegations?: () => DelegationCommandPort | undefined;
  readonly readUserCustomizations?: () => UserCustomizations;
}

/** 复用现有 prepare/execute 合同。prepare 解析参数和对话内的说明文件；通过父 Shell 权限校验后才读项目与数据库。 */
export function createCoreCli(
  db: Database.Database,
  maxOutputCharacters: number,
  fileReader: PhysicalFileReaderPort,
  foregroundMask: ForegroundMaskPort,
  activity: ConversationActivityPorts,
  { environment, listPluginCommands = () => [], schemaExecution, inbox, readScheduledTasks, readDecisions, readDelegations, readBatches, readUserCustomizations }: CoreCliLateOwners,
): CoreCliContribution {
  // 必须用路由配置处的同一份服务；悄悄另建一份会让界面收不到变化。
  const requireCustomizations = (): UserCustomizations => {
    if (!readUserCustomizations) throw new Error('linnya agents 需要传入用户自定义内容服务');
    return readUserCustomizations();
  };
  return {
    prepare({ argv, conversationRoot }) {
      const [command = '--help', ...rest] = argv;
      if (command === '--help' || command === '-h' || command === 'help') {
        return answer(0, `${formatLinnyaCommandOverview(environment, listPluginCommands())}\n\nEach command explains itself: linnya <command> --help`);
      }
      // 只在另一边可用的命令：说明去处。对外部终端来说这也是准入，Shell 里的命令不会因为有实现就放出去。
      const entry = findLinnyaCommand(command);
      if (entry && entry.environment !== 'both' && entry.environment !== environment) {
        return answer(2, describeLinnyaCommandElsewhere(entry));
      }
      const args = asksForLinnyaCommandHelp(rest) ? ['--help'] : rest;
      switch (command) {
        case 'inbox':
          return prepareInboxCli(inbox, args, environment, maxOutputCharacters);
        case 'delegations':
          return prepareDelegationsCli(args, conversationRoot, fileReader, readDelegations);
        case 'needs':
          return prepareNeedsCli(db, args, environment === 'terminal', readBatches);
        case 'progress':
          return prepareProgressCli(db, args);
        case 'decisions':
          return prepareDecisionsCli(args, conversationRoot, environment === 'terminal', {
            decisions: () => readDecisions?.(),
            pin: createDecisionMaterialPinner({ db, fileReader }),
            readOrigin: (agentRunId, conversationId, externalSender) => readDecisionCaller(db, agentRunId, conversationId, externalSender),
            fileReader,
          });
        case 'icons':
          return prepareIconsCli({ argv: args });
        case 'agents':
          return prepareAgentsCli({ db, argv: args, conversationRoot, customizations: requireCustomizations() });
        case 'schedules':
          return prepareSchedulesCli({ db, argv: args, environment, readTasks: readScheduledTasks, readCustomAgents: () => readUserCustomizations?.().customAgents });
        case 'comments':
          return prepareCommentsCli({ db, argv: args, maxOutputCharacters, conversationRoot, fileReader });
        case 'history':
          return prepareHistoryCli(db, args);
        case 'restore':
          return prepareRestoreCli(db, args);
        case 'diff':
          return prepareDiffCli(db, args, conversationRoot);
        case 'schema':
        case 'props':
        case 'query':
        case 'links':
          return prepareSemanticCli({ db, command, argv: args, environment, maxOutputCharacters, schemaExecution });
        case 'changes':
          return prepareChanges(db, args, maxOutputCharacters);
        case 'conversations':
          return prepareConversations(db, args, maxOutputCharacters, activity);
        case 'palette':
          return preparePaletteCli({ db, argv: args, conversationRoot, fileReader });
        case 'image':
          // 图片的子命令各有一行用法，问的是哪一条由它自己认。
          return prepareImageCli({ argv: rest, conversationRoot, fileReader, foregroundMask });
        default:
          return answer(2, describeUnknownCommand(command, listPluginCommands()));
      }
    },
  };
}

function prepareChanges(db: Database.Database, args: readonly string[], maxOutputCharacters: number): BackendPluginCliPreparation {
  if (args.length === 1 && args[0] === '--help') return answer(0, CHANGES_USAGE);
  let filters: ReturnType<typeof parseChangesCommand>;
  try {
    filters = parseChangesCommand(args, new Date());
  } catch (error) {
    return answer(2, `${error instanceof Error ? error.message : '参数无效'}\n${CHANGES_USAGE}`);
  }
  return {
    status: 'ready',
    plan: {
      access: INTERNAL_READ_ACCESS,
      async execute({ projectId, signal }) {
        signal.throwIfAborted();
        if (!projectId) return { exitCode: 2, stdout: '', stderr: '当前对话没有所属项目。\n' };
        const result = createSqliteActionLedger(db).listDocumentChanges({ ...filters, projectId });
        const stdout = formatDocumentChanges(result, id => {
          const node = readPersistedWorkspaceVfsNode(db, id);
          return node ? `workspace:${node.path}` : null;
        }, maxOutputCharacters);
        return { exitCode: 0, stdout, stderr: '' };
      },
    },
  };
}

/**
 * 读别的对话：只读当前项目的对话，只给可读内容（用户的话与 AI 的答复）。
 * 范围由 Host 按已授权对话的项目给出；以后跨项目的个人 Agent 另行授权，不在这里放开。
 */
function prepareConversations(
  db: Database.Database,
  args: readonly string[],
  maxOutputCharacters: number,
  activity: ConversationActivityPorts,
): BackendPluginCliPreparation {
  if (args.length === 1 && args[0] === '--help') return answer(0, CONVERSATIONS_USAGE);
  let command: ConversationsCommand;
  try {
    command = parseConversationsCommand(args);
  } catch (error) {
    return answer(2, `${error instanceof Error ? error.message : '参数无效'}\n${CONVERSATIONS_USAGE}`);
  }
  return {
    status: 'ready',
    plan: {
      access: INTERNAL_READ_ACCESS,
      async execute({ projectId, signal }) {
        signal.throwIfAborted();
        if (!projectId) return { exitCode: 2, stdout: '', stderr: '当前对话没有所属项目。\n' };
        if (command.kind === 'list') {
          const result = await queryProjectConversations(db, { ...command.query, project_id: projectId }, activity);
          const stdout = formatConversationList({
            result,
            limit: command.limit,
            maxCharacters: maxOutputCharacters,
          });
          return { exitCode: 0, stdout, stderr: '' };
        }
        const page = readConversationTranscript(db, {
          scope: { kind: 'project', projectId },
          conversationId: command.conversationId,
          ...(command.afterSeq === null ? {} : { afterSeq: command.afterSeq }),
          limit: command.limit,
        });
        if (!page) return { exitCode: 1, stdout: '', stderr: '当前项目里没有这个对话。\n' };
        const currentActivity = await readConversationActivity(activity, page.conversationId);
        return { exitCode: 0, stdout: formatConversationTranscript(page, maxOutputCharacters, currentActivity), stderr: '' };
      },
    },
  };
}

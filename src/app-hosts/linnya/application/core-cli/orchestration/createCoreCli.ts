import type { DelegationCommandPort } from '../../conversation-delegation';
import { DELEGATIONS_USAGE } from '../functions/parseDelegationsCommand';
import { prepareDelegationsCli } from './prepareDelegationsCli';
import type { SchemaCliExecution } from './executeSchemaCliWork';
import type Database from 'better-sqlite3';
import type { CoreCliContribution } from '../../plugin-cli-shell-bridge';
import type { BackendPluginCliContribution } from '@linnya/plugin-host-contract/backend';
import { describeLinnyaCommandElsewhere, findLinnyaCommand, formatLinnyaCommandOverview } from '@app/schemas/linnya-commands';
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
import { CHANGES_USAGE, parseChangesCommand } from '../functions/parseChangesCommand';
import { CONVERSATIONS_USAGE, parseConversationsCommand, type ConversationsCommand } from '../functions/parseConversationsCommand';
import { AGENTS_USAGE } from '../functions/parseAgentsCommand';
import { IMAGE_USAGE } from '../functions/parseImageCommand';
import { ICONS_USAGE } from '../functions/parseIconsCommand';
import { PALETTE_USAGE } from '../functions/parsePaletteCommand';
import type { PhysicalFileReaderPort } from '../../file-read';
import type { ScheduledTasks } from '../../scheduled-tasks';
import type { ConversationDecisions } from '../../conversation-decisions';
import { createDecisionMaterialPinner } from '../../../adapters/conversation-decisions';
import { DECISIONS_USAGE } from '../functions/parseDecisionsCommand';
import { prepareDecisionsCli } from './prepareDecisionsCli';
import { readDecisionCaller } from './readOriginRun';
import type { UserCustomizations } from '../../user-customizations';
import { prepareAgentsCli } from './prepareAgentsCli';
import { prepareSchedulesCli, SCHEDULES_USAGE } from './prepareSchedulesCli';
import type { WorkbenchBatches } from '../../workbench';
import { NEEDS_USAGE } from '../functions/needsCommand';
import { prepareNeedsCli } from './prepareNeedsCli';
import { prepareProgressCli } from './prepareProgressCli';
import { PROGRESS_USAGE } from '../functions/parseProgressCommand';
import { prepareImageCli } from './prepareImageCli';
import { prepareIconsCli } from './prepareIconsCli';
import { preparePaletteCli } from './preparePaletteCli';
import { prepareSemanticCli, SEMANTIC_CLI_COMMANDS, SEMANTIC_USAGE } from './prepareSemanticCli';
import { DIFF_USAGE, HISTORY_USAGE, RESTORE_USAGE } from '../functions/parseDocumentHistoryDiffCommand';
import { prepareDiffCli, prepareHistoryCli, prepareRestoreCli } from './prepareDocumentHistoryDiffCli';

const CORE_USAGE = `${CHANGES_USAGE}\n${HISTORY_USAGE}\n${DIFF_USAGE}\n${RESTORE_USAGE}\n${CONVERSATIONS_USAGE}\n${PALETTE_USAGE}\n${IMAGE_USAGE}\n${ICONS_USAGE}\n${AGENTS_USAGE}\n${SEMANTIC_USAGE}\n${SCHEDULES_USAGE}\n${DECISIONS_USAGE}\n${DELEGATIONS_USAGE}\n${PROGRESS_USAGE}\n${NEEDS_USAGE}`;
/** 完整帮助：本环境各命令的用法，加上与外部终端共用的命令总览。 */
const CORE_HELP = `${CORE_USAGE}\n\n${formatLinnyaCommandOverview('agent_shell')}`;
const INTERNAL_READ_ACCESS = {
  internalDataAccess: 'required', conversationFiles: 'none', externalFiles: 'denied',
  network: 'denied', guiControl: 'denied', localIpcControl: 'denied',
} as const;

/** 比命令入口晚创建的 owner：执行到那条命令时再取，这个进程没有它时为 undefined。 */
export interface CoreCliLateOwners {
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
  { schemaExecution, readScheduledTasks, readDecisions, readDelegations, readBatches, readUserCustomizations }: CoreCliLateOwners = {},
): CoreCliContribution {
  // 必须用路由配置处的同一份服务；悄悄另建一份会让界面收不到变化。
  const requireCustomizations = (): UserCustomizations => {
    if (!readUserCustomizations) throw new Error('linnya agents 需要传入用户自定义内容服务');
    return readUserCustomizations();
  };
  return {
    prepare({ argv, conversationRoot, externalTool }) {
      const [command, ...rest] = argv;
      // Agent 习惯先问子命令怎么写（decisions create --help）：凡以 --help 结尾，都给这条命令的用法。
      const args = rest[rest.length - 1] === '--help' ? ['--help'] : rest;
      if (command === 'delegations') return prepareDelegationsCli(args, conversationRoot, fileReader, readDelegations);
      if (command === 'schedules') {
        return prepareSchedulesCli(db, args, readScheduledTasks, () => readUserCustomizations?.().customAgents);
      }
      if (command === 'needs') return prepareNeedsCli(db, args, externalTool === true, readBatches);
      if (command === 'progress') return prepareProgressCli(db, args);
      if (command === 'decisions') {
        return prepareDecisionsCli(args, conversationRoot, externalTool === true, {
          decisions: () => readDecisions?.(),
          pin: createDecisionMaterialPinner({ db, fileReader }),
          readOrigin: (agentRunId, conversationId, externalSender) => readDecisionCaller(db, agentRunId, conversationId, externalSender),
          fileReader,
        });
      }
      if (command === 'history') return prepareHistoryCli(db, args);
      if (command === 'restore') return prepareRestoreCli(db, args);
      if (command === 'diff') return prepareDiffCli(db, args, conversationRoot);
      if (command === 'palette') return preparePaletteCli({ db, argv: args, conversationRoot, fileReader });
      if (command === 'image') return prepareImageCli({ argv: args, conversationRoot, fileReader, foregroundMask });
      if (command === 'icons') {
        return prepareIconsCli({ argv: args });
      }
      if (command === 'agents') {
        return prepareAgentsCli({ db, argv: args, conversationRoot, customizations: requireCustomizations() });
      }
      const semantic = SEMANTIC_CLI_COMMANDS.find(name => name === command);
      if (semantic) return prepareSemanticCli({ db, command: semantic, argv: args, maxOutputCharacters, schemaExecution });
      if (argv.length === 1 && command === '--help') {
        return { status: 'completed', result: { exitCode: 0, stdout: CORE_HELP + '\n', stderr: '' } };
      }
      if (command === 'changes' && args.length === 1 && args[0] === '--help') {
        return { status: 'completed', result: { exitCode: 0, stdout: CHANGES_USAGE + '\n', stderr: '' } };
      }
      if (command === 'conversations') return prepareConversations(db, args, maxOutputCharacters, activity);
      if (command !== 'changes') {
        // 外部终端里的对话控制命令在 Shell 里不可用：说明去处，不把整份用法倒出来。
        const elsewhere = command === undefined ? undefined : findLinnyaCommand(command);
        if (elsewhere?.environment === 'terminal') {
          return { status: 'completed', result: { exitCode: 2, stdout: '', stderr: describeLinnyaCommandElsewhere(elsewhere) + '\n' } };
        }
        return { status: 'completed', result: { exitCode: 2, stdout: '', stderr: CORE_HELP + '\n' } };
      }
      let filters: ReturnType<typeof parseChangesCommand>;
      try {
        filters = parseChangesCommand(args, new Date());
      } catch (error) {
        const reason = error instanceof Error ? error.message : '参数无效';
        return { status: 'completed', result: { exitCode: 2, stdout: '', stderr: `${reason}\n${CHANGES_USAGE}\n` } };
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
): ReturnType<BackendPluginCliContribution['prepare']> {
  if (args.length === 1 && args[0] === '--help') {
    return { status: 'completed', result: { exitCode: 0, stdout: CONVERSATIONS_USAGE + '\n', stderr: '' } };
  }
  let command: ConversationsCommand;
  try {
    command = parseConversationsCommand(args);
  } catch (error) {
    const reason = error instanceof Error ? error.message : '参数无效';
    return { status: 'completed', result: { exitCode: 2, stdout: '', stderr: `${reason}\n${CONVERSATIONS_USAGE}\n` } };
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

import type Database from 'better-sqlite3';
import type { BackendPluginCliPreparation } from '@linnya/plugin-host-contract/backend';
import { NeedsRequestError, type BatchSelection, type WorkbenchBatches } from '../../workbench';
import { formatNeeds, NEEDS_USAGE, parseNeedsCommand } from '../functions/needsCommand';
import { canRequestConfirmation } from './readOriginRun';

const failure = (stderr: string, exitCode = 1) => ({ exitCode, stdout: '', stderr: `${stderr}\n` });
const success = (stdout: string) => ({ exitCode: 0, stdout, stderr: '' });

export function prepareNeedsCli(db: Database.Database, argv: readonly string[], externalTool: boolean, readBatches?: () => WorkbenchBatches | undefined): BackendPluginCliPreparation {
  if (argv[0] === '--help') return { status: 'completed', result: success(`${NEEDS_USAGE}\n`) };
  let selection: BatchSelection | null;
  try {
    selection = parseNeedsCommand(argv);
  } catch (error) {
    return { status: 'completed', result: failure(`${error instanceof Error ? error.message : '参数无效'}\n${NEEDS_USAGE}`, 2) };
  }
  return { status: 'ready', plan: {
    access: { internalDataAccess: selection ? 'write' : 'required', conversationFiles: 'none', externalFiles: 'denied',
      network: 'denied', guiControl: 'denied', localIpcControl: 'denied' },
    async execute({ projectId, conversationId, agentRunId, signal, externalSender }) {
      signal.throwIfAborted();
      if (!projectId || !conversationId) return failure('请在项目对话内使用 needs。', 2);
      const batches = readBatches?.();
      if (!batches) return failure('当前无法读取待处理事项。', 69);
      try {
        if (!selection) return success(formatNeeds(await batches.list(projectId, signal)));
        // 外部工具没有可借用的前台 Agent 身份。入口由 Host 绑定，发件人只用来署名。
        if (!externalTool && !await canRequestConfirmation(db, agentRunId, conversationId)) {
          return failure('仅有写权限的前台根运行可以请求用户确认。', 77);
        }
        const report = await batches.confirm({ selection, projectId, signal, requester: externalTool
          ? { kind: 'external', name: externalSender?.name ?? null } : { kind: 'conversation', conversation_id: conversationId } });
        return success(formatNeeds(report));
      } catch (error) {
        if (error instanceof NeedsRequestError) return failure(error.message);
        throw error;
      }
    },
  } };
}

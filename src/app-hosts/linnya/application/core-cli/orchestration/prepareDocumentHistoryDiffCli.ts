import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type {
  BackendPluginCliAccessPlan,
  BackendPluginCliPreparation,
  BackendPluginCliResult,
} from '@linnya/plugin-host-contract/backend';
import { DocumentVersionDiffReportSchema } from '@app/schemas/document-version-diff';
import { formatConversationFileLocator } from '@app/schemas/file-locator';
import { DIFF_USAGE, HISTORY_USAGE, RESTORE_USAGE } from '@app/schemas/linnya-command-usage';
import { DocumentVersionDiffError } from 'src/domains/document-history';
import { createWorkspaceDocumentHistoryOperations } from '../../../adapters/document-history/createWorkspaceDocumentHistoryOperations';
import { resolveWorkspaceHistoryDocument } from '../../../adapters/document-history/resolveWorkspaceHistoryDocument';
import { createWorkspaceDocumentVersionDiffReader } from '../../../adapters/document-version-diff/createWorkspaceDocumentVersionDiffReader';
import {
  UnsafeConversationSubdirectoryError,
  ensureConversationSubdirectory,
} from '../../../adapters/conversation-subdirectory';
import {
  parseRestoreCommand,
  type RestoreCliCommand,
  parseDiffCommand,
  parseHistoryCommand,
  type DiffCliCommand,
  type HistoryCliCommand,
} from '../functions/parseDocumentHistoryDiffCommand';

const DOCUMENT_DIFFS_SUBDIRECTORY = 'document-diffs';

const INTERNAL_READ_ACCESS: BackendPluginCliAccessPlan = {
  internalDataAccess: 'required',
  conversationFiles: 'none',
  externalFiles: 'denied',
  network: 'denied',
  guiControl: 'denied',
  localIpcControl: 'denied',
};

const INTERNAL_READ_CONVERSATION_WRITE_ACCESS: BackendPluginCliAccessPlan = {
  ...INTERNAL_READ_ACCESS,
  conversationFiles: 'write',
};

function failJson(code: string, message: string, availableOrders?: readonly number[]): BackendPluginCliResult {
  return {
    exitCode: 1,
    stdout: '',
    stderr: `${JSON.stringify({
      ok: false,
      error: {
        code,
        message,
        ...(availableOrders ? { availableOrders } : {}),
      },
    })}\n`,
  };
}

function buildDiffFileName(input: {
  readonly documentId: string;
  readonly fromOrder: number;
  readonly toOrder: number;
  readonly mode: string;
  readonly contextLines: number;
}): string {
  const hash8 = createHash('sha256').update(input.documentId).digest('hex').slice(0, 8);
  const rand6 = randomUUID().replace(/-/g, '').slice(0, 6);
  return `doc-${hash8}-v${input.fromOrder}-v${input.toOrder}-${input.mode}-c${input.contextLines}-${rand6}.diff`;
}

async function writeUniqueDiffArtifact(input: {
  readonly conversationRoot: string;
  readonly fileName: string;
  readonly unifiedDiff: string;
}): Promise<{ readonly fileName: string; readonly sizeBytes: number; readonly filePath: string }> {
  let directory: string;
  try {
    directory = await ensureConversationSubdirectory(input.conversationRoot, DOCUMENT_DIFFS_SUBDIRECTORY);
  } catch (error) {
    const message = error instanceof UnsafeConversationSubdirectoryError
      ? error.message
      : 'Conversation document-diffs subdirectory could not be prepared.';
    throw new DocumentVersionDiffError('output_unwritable', message, { cause: error });
  }
  const target = path.join(directory, input.fileName);
  const bytes = Buffer.from(input.unifiedDiff, 'utf8');
  try {
    await fs.writeFile(target, bytes, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    throw new DocumentVersionDiffError(
      'output_unwritable',
      `Failed to write diff output file ${input.fileName}.`,
      { cause: error },
    );
  }
  return {
    fileName: input.fileName,
    sizeBytes: bytes.byteLength,
    filePath: formatConversationFileLocator(path.posix.join(DOCUMENT_DIFFS_SUBDIRECTORY, input.fileName)),
  };
}

export function prepareHistoryCli(db: Database.Database, argv: readonly string[]): BackendPluginCliPreparation {
  let parsed: HistoryCliCommand;
  try {
    parsed = parseHistoryCommand(argv);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Invalid arguments';
    return { status: 'completed', result: { exitCode: 2, stdout: '', stderr: `${reason}\n${HISTORY_USAGE}\n` } };
  }
  if (parsed.kind === 'help') {
    return { status: 'completed', result: { exitCode: 0, stdout: `${HISTORY_USAGE}\n`, stderr: '' } };
  }

  return {
    status: 'ready',
    plan: {
      access: INTERNAL_READ_ACCESS,
      async execute({ projectId, conversationId, agentRunId, signal }) {
        signal.throwIfAborted();
        if (!projectId) {
          return { exitCode: 2, stdout: '', stderr: 'Current conversation does not belong to a project.\n' };
        }
        try {
          const reader = createWorkspaceDocumentVersionDiffReader(db);
          const report = await reader.listHistory({
            projectId,
            documentPath: parsed.documentPath,
            limit: parsed.limit,
            viewer: { conversationId, agentRunId },
          });
          return { exitCode: 0, stdout: `${JSON.stringify(report, null, 2)}\n`, stderr: '' };
        } catch (error) {
          if (error instanceof DocumentVersionDiffError) {
            return failJson(error.code, error.message, error.availableOrders);
          }
          throw error;
        }
      },
    },
  };
}

export function prepareDiffCli(
  db: Database.Database,
  argv: readonly string[],
  conversationRoot: string,
): BackendPluginCliPreparation {
  let parsed: DiffCliCommand;
  try {
    parsed = parseDiffCommand(argv);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Invalid arguments';
    return { status: 'completed', result: { exitCode: 2, stdout: '', stderr: `${reason}\n${DIFF_USAGE}\n` } };
  }
  if (parsed.kind === 'help') {
    return { status: 'completed', result: { exitCode: 0, stdout: `${DIFF_USAGE}\n`, stderr: '' } };
  }

  return {
    status: 'ready',
    plan: {
      access: parsed.out ? INTERNAL_READ_CONVERSATION_WRITE_ACCESS : INTERNAL_READ_ACCESS,
      async execute({ projectId, conversationId, agentRunId, signal }) {
        signal.throwIfAborted();
        if (!projectId) {
          return { exitCode: 2, stdout: '', stderr: 'Current conversation does not belong to a project.\n' };
        }
        try {
          const reader = createWorkspaceDocumentVersionDiffReader(db);
          const viewer = { conversationId, agentRunId };
          if (!parsed.out) {
            const report = await reader.diffInline({
              projectId,
              documentPath: parsed.documentPath,
              from: parsed.from,
              to: parsed.to,
              mode: parsed.mode,
              lineEndingPolicy: parsed.lineEndingPolicy,
              contextLines: parsed.contextLines,
              viewer,
            });
            return { exitCode: 0, stdout: `${JSON.stringify(report, null, 2)}\n`, stderr: '' };
          }

          const prepared = await reader.prepareDiff({
            projectId,
            documentPath: parsed.documentPath,
            from: parsed.from,
            to: parsed.to,
            mode: parsed.mode,
            lineEndingPolicy: parsed.lineEndingPolicy,
            contextLines: parsed.contextLines,
            viewer,
          });
          signal.throwIfAborted();
          const fileName = buildDiffFileName({
            documentId: prepared.reportWithoutOutput.documentId,
            fromOrder: prepared.reportWithoutOutput.from.order,
            toOrder: prepared.reportWithoutOutput.to.order,
            mode: prepared.reportWithoutOutput.mode,
            contextLines: parsed.contextLines,
          });
          const written = await writeUniqueDiffArtifact({
            conversationRoot,
            fileName,
            unifiedDiff: prepared.unifiedDiff,
          });
          const report = DocumentVersionDiffReportSchema.parse({
            ...prepared.reportWithoutOutput,
            output: {
              mode: 'file',
              truncated: false,
              totalBytes: written.sizeBytes,
              displayedBytes: 0,
              filePath: written.filePath,
              fileName: written.fileName,
            },
          });
          return { exitCode: 0, stdout: `${JSON.stringify(report, null, 2)}\n`, stderr: '' };
        } catch (error) {
          if (error instanceof DocumentVersionDiffError) {
            return failJson(error.code, error.message, error.availableOrders);
          }
          throw error;
        }
      },
    },
  };
}

export function prepareRestoreCli(db: Database.Database, argv: readonly string[]): BackendPluginCliPreparation {
  let parsed: RestoreCliCommand;
  try {
    parsed = parseRestoreCommand(argv);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Invalid arguments';
    return { status: 'completed', result: { exitCode: 2, stdout: '', stderr: `${reason}\n${RESTORE_USAGE}\n` } };
  }
  if (parsed.kind === 'help') {
    return { status: 'completed', result: { exitCode: 0, stdout: `${RESTORE_USAGE}\n`, stderr: '' } };
  }

  return {
    status: 'ready',
    plan: {
      // 必须先经命令桥裁决内部写权限，再读取项目与版本；不使用 Renderer 的用户身份。
      access: { ...INTERNAL_READ_ACCESS, internalDataAccess: 'write' },
      async execute({ projectId, recordDocumentChange, signal }) {
        signal.throwIfAborted();
        if (!projectId) {
          return { exitCode: 2, stdout: '', stderr: 'Current conversation does not belong to a project.\n' };
        }
        const node = await resolveWorkspaceHistoryDocument(db, projectId, parsed.documentPath);
        if (!node) return failJson('document_not_found', `Document not found in current project: ${parsed.documentPath}`);
        signal.throwIfAborted();
        const operations = createWorkspaceDocumentHistoryOperations({ getDb: () => db }, projectId);
        const result = await operations.restoreByOrder(node.id, parsed.order, recordDocumentChange);
        if (!result.success) {
          return failJson(result.code, result.code === 'version_conflict'
            ? 'Refresh history and choose an earlier version. Resolve pending text edits in the app first.'
            : `Cannot restore version ${parsed.order} of ${node.documentPath}: ${result.code}`);
        }
        const report = {
          documentPath: node.documentPath, documentId: node.id, docType: node.docType,
          current: result.current,
        };
        return { exitCode: 0, stdout: `${JSON.stringify(report, null, 2)}\n`, stderr: '' };
      },
    },
  };
}

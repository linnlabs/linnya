import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
  BackendPluginCliAccessPlan,
  BackendPluginCliExecutionContext,
  BackendPluginCliPreparation,
  BackendPluginCliResult,
} from '@linnya/plugin-host-contract/backend';
import {
  DEFAULT_PROMPT_KEY,
  DOCUMENT_COMMENT_BODY_MAX_LENGTH,
  DocumentCommentBodySchema,
  toReadModelAgentId,
  type DocumentCommentAuthor,
  type DocumentCommentFailureCode,
  type DocumentCommentThread,
} from '@app/schemas';
import { createRunAgentsReader, readStoredRunActor } from 'src/domains/action-ledger';
import { createWorkspaceMutationPublisher } from 'src/features/workspace/orchestration/workspaceMutationPublisherRegistry';
import type { PhysicalFileReaderPort } from '../../file-read';
import { PhysicalFileReadError, resolveConversationFilePath } from '../../file-read';
import { createWorkspaceDocumentCommentOperations } from '../../../adapters/document-comments/createWorkspaceDocumentCommentOperations';
import { resolveWorkspaceHistoryDocument } from '../../../adapters/document-history/resolveWorkspaceHistoryDocument';
import { getAllRegisteredAgentDefinitionsForStaticCatalog } from '../../../plugin-registry/builtin';
import { projectAgentEntries } from '../../project-agents/functions/projectAgentEntries';
import { formatCommentShow, formatCommentsList } from '../functions/formatComments';
import {
  COMMENTS_USAGE,
  parseCommentsCommand,
  type CommentsCliCommand,
} from '../functions/parseCommentsCommand';

const INTERNAL_READ_ACCESS: BackendPluginCliAccessPlan = {
  internalDataAccess: 'required',
  conversationFiles: 'none',
  externalFiles: 'denied',
  network: 'denied',
  guiControl: 'denied',
  localIpcControl: 'denied',
};

function failJson(code: DocumentCommentFailureCode, message: string): BackendPluginCliResult {
  return {
    exitCode: 1,
    stdout: '',
    stderr: `${JSON.stringify({ ok: false, error: { code, message } })}\n`,
  };
}

function failUsage(message: string): BackendPluginCliResult {
  return { exitCode: 2, stdout: '', stderr: `${message}\n${COMMENTS_USAGE}\n` };
}

function failureMessage(code: DocumentCommentFailureCode, documentPath: string, input: {
  readonly part?: string;
  readonly quote?: string | null;
}): string {
  switch (code) {
    case 'document_not_found':
      return `当前项目里找不到这份文档（可能已移入回收站）：${documentPath}。用 list_files 或 linnya query 确认路径。`;
    case 'comments_unavailable':
      return '这份文档不支持评论，或它的插件已停用。只能评论 Markdown 和支持评论的插件文档。';
    case 'comment_not_found':
      return `找不到这条评论或回复。用 linnya comments list ${documentPath} --all 查看可用编号。`;
    case 'comment_exists':
      return '评论编号已存在，请重试。';
    case 'part_not_found':
      return `要评论的位置不在文档里${input.part ? `：${input.part}` : ''}。用 read_file 查看当前块短编号（例如 #aZ3kP9），或使用文档类型自己的编号。`;
    case 'quote_not_found':
      return input.quote
        ? `在所选位置里找不到原文“${input.quote}”。检查 --quote 是否与正文一致（跨行时保留换行）。`
        : '在所选位置里找不到原文。检查 --quote 是否与正文一致（跨行时保留换行）。';
    case 'not_allowed':
      return '不能执行这个操作：只能修改或删除自己写的评论；删除整条讨论时不能有别人的回复；标为已解决、重新打开和撤回只有用户能在界面里做。';
    case 'comment_failed':
      return '评论操作失败。请重试；如果仍然失败，检查文档是否可读。';
  }
}

function agentDisplayNames(): Map<string, string> {
  return new Map(projectAgentEntries(getAllRegisteredAgentDefinitionsForStaticCatalog())
    .map(entry => [entry.id, entry.displayName]));
}

function commentAuthor(
  db: Database.Database,
  context: BackendPluginCliExecutionContext,
  names: ReadonlyMap<string, string>,
): DocumentCommentAuthor {
  const conversationId = context.conversationId ?? null;
  if (context.externalSender) {
    return { kind: 'external', name: context.externalSender.name ?? null, conversationId };
  }
  if (!context.agentRunId) return { kind: 'external', name: null, conversationId };
  const actor = readStoredRunActor(db, context.agentRunId, conversationId);
  // 找不到运行记录时按没报名字的外部调用方处理：可以写，但不能删别人的。
  if (!actor) return { kind: 'external', name: null, conversationId };
  const agents = createRunAgentsReader(db)({ runId: actor.runId, rootRunId: actor.rootRunId });
  const agentId = toReadModelAgentId(agents.rootAgentId);
  const registeredId = agentId ?? DEFAULT_PROMPT_KEY;
  return { kind: 'agent', agentId, name: names.get(registeredId) ?? registeredId, conversationId };
}

async function readText(
  input: { readonly text: string | null; readonly textFile: string | null },
  conversationRoot: string,
  fileReader: PhysicalFileReaderPort,
): Promise<{ readonly ok: true; readonly text: string } | { readonly ok: false; readonly message: string }> {
  if (input.text !== null) return { ok: true, text: input.text };
  const reference = input.textFile ?? '';
  const absolutePath = resolveConversationFilePath(conversationRoot, reference);
  if (!absolutePath) {
    return { ok: false, message: `--text-file 只接受当前会话目录里的相对路径或 conversation:/ 路径：${reference}` };
  }
  try {
    const physical = await fileReader.readFile({
      absolutePath,
      scope: { kind: 'conversation', rootPath: conversationRoot },
    });
    if (physical.kind !== 'text') {
      return { ok: false, message: `--text-file 不是 UTF-8 文本文件：${reference}` };
    }
    return { ok: true, text: physical.text };
  } catch (error) {
    if (error instanceof PhysicalFileReadError) {
      return { ok: false, message: `读不出 --text-file ${reference}：${error.message}` };
    }
    throw error;
  }
}

function authorFormatter(names: ReadonlyMap<string, string>) {
  return (author: DocumentCommentAuthor): string => {
    if (author.kind === 'user') return '用户';
    if (author.kind === 'external') return author.name ?? 'Linnya CLI';
    if (author.agentId === null) return author.name;
    return names.get(author.agentId) ?? author.name;
  };
}

function findThread(threads: readonly DocumentCommentThread[], commentId: string): DocumentCommentThread | undefined {
  return threads.find(thread => thread.id === commentId || thread.replies.some(reply => reply.id === commentId));
}

export function prepareCommentsCli(input: {
  readonly db: Database.Database;
  readonly argv: readonly string[];
  readonly maxOutputCharacters: number;
  readonly conversationRoot: string;
  readonly fileReader: PhysicalFileReaderPort;
}): BackendPluginCliPreparation {
  let parsed: CommentsCliCommand;
  try {
    parsed = parseCommentsCommand(input.argv);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Invalid arguments';
    return { status: 'completed', result: { exitCode: 2, stdout: '', stderr: `${reason}\n${COMMENTS_USAGE}\n` } };
  }
  if (parsed.kind === 'help') {
    return { status: 'completed', result: { exitCode: 0, stdout: `${COMMENTS_USAGE}\n`, stderr: '' } };
  }

  const write = parsed.kind !== 'list' && parsed.kind !== 'show';
  const textFile = (parsed.kind === 'add' || parsed.kind === 'reply') && parsed.textFile !== null;
  return {
    status: 'ready',
    plan: {
      access: {
        ...INTERNAL_READ_ACCESS,
        internalDataAccess: write ? 'write' : 'required',
        ...(textFile ? { conversationFiles: 'read' as const } : {}),
      },
      async execute(context) {
        const { projectId, signal } = context;
        signal.throwIfAborted();
        if (!projectId) {
          return { exitCode: 2, stdout: '', stderr: 'Current conversation does not belong to a project.\n' };
        }
        const node = await resolveWorkspaceHistoryDocument(input.db, projectId, parsed.documentPath);
        if (!node) {
          return failJson('document_not_found', failureMessage('document_not_found', parsed.documentPath, {}));
        }
        signal.throwIfAborted();
        const operations = createWorkspaceDocumentCommentOperations({
          databaseService: { getDb: () => input.db },
          publisher: createWorkspaceMutationPublisher(),
          projectId,
        });
        const names = agentDisplayNames();
        const formatAuthor = authorFormatter(names);
        const author = write ? commentAuthor(input.db, context, names) : { kind: 'user' as const };

        if (parsed.kind === 'list') {
          const result = await operations.list(node.id);
          if (!result.success) {
            return failJson(result.code, failureMessage(result.code, parsed.documentPath, {}));
          }
          const threads = result.threads.filter(thread => parsed.filter === 'all'
            || (parsed.filter === 'resolved' ? thread.resolvedAt !== null : thread.resolvedAt === null));
          return {
            exitCode: 0,
            stdout: formatCommentsList({
              threads,
              maxCharacters: input.maxOutputCharacters,
              json: parsed.json,
              author: formatAuthor,
            }),
            stderr: '',
          };
        }

        if (parsed.kind === 'show') {
          const result = await operations.list(node.id);
          if (!result.success) {
            return failJson(result.code, failureMessage(result.code, parsed.documentPath, {}));
          }
          const thread = findThread(result.threads, parsed.commentId);
          if (!thread) {
            return failJson('comment_not_found', `找不到评论 ${parsed.commentId}。用 linnya comments list ${parsed.documentPath} --all 查看可用编号。`);
          }
          return {
            exitCode: 0,
            stdout: formatCommentShow({
              thread,
              maxCharacters: input.maxOutputCharacters,
              json: parsed.json,
              author: formatAuthor,
            }),
            stderr: '',
          };
        }

        if (parsed.kind === 'reply' || parsed.kind === 'add') {
          const loaded = await readText(parsed, input.conversationRoot, input.fileReader);
          if (!loaded.ok) return failJson('comment_failed', loaded.message);
          const body = DocumentCommentBodySchema.safeParse(loaded.text);
          if (!body.success) {
            return failUsage(`评论正文不能为空，最多 ${DOCUMENT_COMMENT_BODY_MAX_LENGTH} 字。`);
          }
          signal.throwIfAborted();
          if (parsed.kind === 'reply') {
            const replyId = `reply-${randomUUID()}`;
            const result = await operations.apply(node.id, {
              type: 'reply', threadId: parsed.threadId, commentId: replyId, body: body.data,
            }, author);
            if (!result.success) {
              return failJson(result.code, failureMessage(result.code, parsed.documentPath, {}));
            }
            return { exitCode: 0, stdout: `已回复 ${replyId}\n`, stderr: '' };
          }
          const located = await operations.locate(node.id, parsed.part, parsed.quoteText);
          if (located.status === 'quote_ambiguous') {
            return failJson('quote_not_found',
              `原文出现 ${located.occurrences} 处，无法确定是哪一处。请把 --quote 写长一点，带上前后文。`);
          }
          const failAdd = (code: DocumentCommentFailureCode) =>
            failJson(code, failureMessage(code, parsed.documentPath, { part: parsed.part, quote: parsed.quoteText }));
          if (located.status === 'failed') return failAdd(located.code);
          const commentId = `comment-${randomUUID()}`;
          const result = await operations.apply(node.id, {
            type: 'create', commentId, part: located.part, quote: located.quote, body: body.data,
          }, author);
          if (!result.success) return failAdd(result.code);
          return { exitCode: 0, stdout: `已添加 ${commentId}\n`, stderr: '' };
        }

        const result = await operations.apply(node.id, { type: 'delete', commentId: parsed.commentId }, author);
        if (!result.success) {
          return failJson(result.code, failureMessage(result.code, parsed.documentPath, {}));
        }
        return { exitCode: 0, stdout: `已删除 ${parsed.commentId}\n`, stderr: '' };
      },
    },
  };
}

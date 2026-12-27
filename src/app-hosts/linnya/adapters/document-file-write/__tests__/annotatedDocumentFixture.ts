import { afterEach } from 'vitest';
import { RunIdSchema } from '@linnlabs/linnkit/contracts';
import {
  encodeMarkdownAnnotationComment,
  MarkdownAnnotationsSchema,
  WorkspaceEditFileResultSchema,
  WorkspaceGrepResultSchema,
  WorkspaceReadFileResultSchema,
  WorkspaceWriteFileResultSchema,
  type ConversationExternalSender,
  type MarkdownAnnotation,
} from '@app/schemas';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { createProjectLifecycle } from 'src/domains/projects';
import { attachCitationSequence } from 'src/domains/citation';
import { openDocumentCommentTable } from 'src/domains/comments';
import {
  createMarkdownReadDatabase, MarkdownDocumentService, PendingRevisionApplyService, readMarkdownVfsContent,
} from 'src/domains/markdown';
import type { ToolContext } from 'src/tools/types';
import { GrepTool } from 'src/tools/workspace/grep/GrepTool';
import { ReadFileTool } from 'src/tools/workspace/read_file/ReadFileTool';
import { WriteFileTool } from 'src/tools/workspace/write_file/WriteFileTool';
import { EditFileTool } from 'src/tools/workspace/edit_file/EditFileTool';

const locator = 'workspace:/note.md';
const databases: DatabaseService[] = [];
afterEach(() => { databases.splice(0).forEach(database => database.close()); });

export function userAnnotation(id: string): MarkdownAnnotation {
  return {
    id, content: `用户批注 ${id}`, author: 'User', state: 'confirmed',
    createdAt: '2026-09-04T00:00:00.000Z', updatedAt: '2026-09-04T00:00:00.000Z',
    resolvedAt: null, replies: [], meta: { source: 'manual' },
  };
}

export function agentAnnotation(id: string): MarkdownAnnotation {
  return { ...userAnnotation(id), content: `Agent 批注 ${id}`, author: 'Linnya Agent', meta: { source: 'agent' } };
}

export interface AnnotatedDocumentRun {
  readonly runId: string;
  readonly agentSpecId: string | null;
  readonly parentRunId?: string;
  readonly externalSender?: ConversationExternalSender;
}

const toAnnotation = (value: string | MarkdownAnnotation) => typeof value === 'string' ? userAnnotation(value) : value;
export const comment = (value: string | MarkdownAnnotation) => encodeMarkdownAnnotationComment(toAnnotation(value));
export const annotated = (text: string, value: string | MarkdownAnnotation) => `${text}\n\n${comment(value)}`;

/** 正文块的编号固定为 b0、b1…；其余各项是该段上的批注，只给编号时表示用户写的批注。 */
export async function setupAnnotatedDocument(
  paragraphs: ReadonlyArray<readonly [text: string, ...annotations: Array<string | MarkdownAnnotation>]>,
  options: {
    readonly conversationId?: string;
    readonly runs?: readonly AnnotatedDocumentRun[];
    readonly runId?: string;
  } = {},
) {
  const database = new DatabaseService(':memory:');
  databases.push(database);
  database.initialize();
  const db = database.getDb();
  const projectId = createProjectLifecycle(db).create({ name: 'Annotated document' });
  let revisionMode: 'review' | 'auto_accept' = 'review';
  const conversationId = options.conversationId ?? 'annotated-document';
  if (options.runs?.length) {
    db.prepare('INSERT INTO conversations (conversation_id, title, project_id, created_at, last_event_at) VALUES (?, ?, ?, ?, ?)')
      .run(conversationId, 'Annotated document', projectId, 1, 1);
    const insertRun = db.prepare(
      'INSERT INTO runs (id, conversation_id, kind, status, parent_run_id, agent_spec_id, start_ts, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    for (const run of options.runs) {
      insertRun.run(
        run.runId, conversationId, 'agent', 'running', run.parentRunId ?? null, run.agentSpecId, 1,
        run.externalSender ? JSON.stringify({ externalSender: run.externalSender }) : null,
      );
    }
  }
  const workspaceService = new WorkspaceService(db);
  const contextFor = (runId: string | undefined): ToolContext => {
    const context: ToolContext = {
      readMarkdownRevisionSettings: () => ({ mode: revisionMode }),
      databaseService: database, workspaceService, workspaceProjectId: projectId, conversationId,
      ...(runId ? { runId: RunIdSchema.parse(runId) } : {}),
    };
    attachCitationSequence(context, { offset: 0 });
    return context;
  };
  const context = contextFor(options.runId);
  const reader = new ReadFileTool();
  const writer = new WriteFileTool();
  const editor = new EditFileTool();
  const grep = new GrepTool();
  const runFor = (identity?: { readonly runId?: string }) => identity?.runId ?? options.runId;
  const write = async (content: string, identity?: { readonly runId?: string }) =>
    WorkspaceWriteFileResultSchema.parse(JSON.parse(
      await writer.run({ locator, content }, contextFor(runFor(identity))),
    ));
  const { data: { documentId } } = await write('占位');
  const store = new MarkdownDocumentService(db);
  store.updateDocument(documentId, {
    type: 'doc',
    content: paragraphs.map(([text, ...annotations], index) => ({
      type: 'rootBlock',
      attrs: { id: `b${index}`, annotations: annotations.map(toAnnotation) },
      content: [{ type: 'baseBlock', attrs: { id: `i${index}` }, content: text ? [{ type: 'text', text }] : [] }],
    })),
  });
  return {
    write,
    /** 之后的写入直接进正文，不再等用户决定。 */
    autoAccept: () => { revisionMode = 'auto_accept'; },
    /** 用同一工具新建另一份文档，返回落库的批注。 */
    createWithAnnotations: async (
      content: string,
      identity?: { readonly runId?: string; readonly locator?: string },
    ) => {
      const result = WorkspaceWriteFileResultSchema.parse(JSON.parse(
        await writer.run(
          { locator: identity?.locator ?? 'workspace:/created.md', content },
          contextFor(runFor(identity)),
        ),
      ));
      return store.getDocument(result.data.documentId).content
        .flatMap(root => MarkdownAnnotationsSchema.parse(root.attrs?.annotations ?? []));
    },
    edit: async (oldString: string, newString: string, identity?: { readonly runId?: string }) =>
      WorkspaceEditFileResultSchema.parse(JSON.parse(
        await editor.run({ locator, old_string: oldString, new_string: newString }, contextFor(runFor(identity))),
      )),
    read: async () => WorkspaceReadFileResultSchema.parse(JSON.parse(await reader.run({ locator }, context))).observation,
    /** read_file、edit_file 与搜索共用的当前稿原文，不带行号。 */
    currentText: () => {
      const content = readMarkdownVfsContent({ db: createMarkdownReadDatabase(db), documentId });
      if (!content) throw new Error('Missing current text');
      return content.text;
    },
    grepLines: async (pattern: string) => WorkspaceGrepResultSchema.parse(JSON.parse(await grep.run({ pattern }, context)))
      .data.matches.map(match => match.line),
    document: () => store.getDocument(documentId),
    /** 每段的编号与其上的批注编号，按文档顺序。 */
    annotations: () => store.getDocument(documentId).content.map(root => [
      root.attrs?.id,
      MarkdownAnnotationsSchema.parse(root.attrs?.annotations ?? []).map(annotation => annotation.id),
    ]),
    /** 段落没了、转存到评论表的评论。 */
    detachedComments: () => openDocumentCommentTable(db, documentId).threads().map(thread => thread.body),
    pending: () => store.getPendingRevisions(documentId)
      .map(row => [row.target_block_id, row.operation, row.new_markdown, row.revision]),
    /** 省略 blockId 表示全部接受或拒绝。 */
    decide: async (mode: 'accept' | 'reject', blockId?: string) => {
      const version = store.getLatestVersion(documentId);
      if (!version) throw new Error('Missing document version');
      await new PendingRevisionApplyService(store).commitEditorRevision({
        documentId, expectedVersionNumber: version.version_number,
        expectedPending: store.getPendingRevisions(documentId).map(({ id, revision }) => ({ id, revision })),
        baseline: store.getDocument(documentId), decision: { mode, ...(blockId ? { blockId } : {}) },
      });
    },
  };
}

/** 逐段列出待审提议，顺序与文档一致。原有段落用固定编号；新增段落编号随机，只看正文。 */
export function proposals(doc: Awaited<ReturnType<typeof setupAnnotatedDocument>>): string[] {
  const rows = new Map(doc.pending().map(row => [row[0], row]));
  return doc.annotations().flatMap(([id]) => {
    const row = typeof id === 'string' ? rows.get(id) : undefined;
    return row ? [`${row[1] === 'insert' ? '新' : row[0]} ${row[1]} ${row[2]}`.trim()] : [];
  });
}

import { afterEach } from 'vitest';
import {
  encodeMarkdownAnnotationComment,
  MarkdownAnnotationsSchema,
  WorkspaceEditFileResultSchema,
  WorkspaceGrepResultSchema,
  WorkspaceReadFileResultSchema,
  WorkspaceWriteFileResultSchema,
  type MarkdownAnnotation,
} from '@app/schemas';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { createProjectLifecycle } from 'src/domains/projects';
import { attachCitationSequence } from 'src/domains/citation';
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

export const comment = (id: string) => encodeMarkdownAnnotationComment(userAnnotation(id));
export const annotated = (text: string, id: string) => `${text}\n\n${comment(id)}`;

/** 正文块的编号固定为 b0、b1…；其余各项是用户写在该段上的批注编号。 */
export async function setupAnnotatedDocument(paragraphs: ReadonlyArray<readonly [text: string, ...annotationIds: string[]]>) {
  const database = new DatabaseService(':memory:');
  databases.push(database);
  database.initialize();
  const db = database.getDb();
  const projectId = createProjectLifecycle(db).create({ name: 'Annotated document' });
  const context: ToolContext = {
    databaseService: database, workspaceService: new WorkspaceService(db),
    workspaceProjectId: projectId, conversationId: 'annotated-document',
  };
  attachCitationSequence(context, { offset: 0 });
  const reader = new ReadFileTool();
  const writer = new WriteFileTool();
  const editor = new EditFileTool();
  const grep = new GrepTool();
  const write = async (content: string) =>
    WorkspaceWriteFileResultSchema.parse(JSON.parse(await writer.run({ locator, content }, context)));
  const { data: { documentId } } = await write('占位');
  const store = new MarkdownDocumentService(db);
  store.updateDocument(documentId, {
    type: 'doc',
    content: paragraphs.map(([text, ...annotationIds], index) => ({
      type: 'rootBlock',
      attrs: { id: `b${index}`, annotations: annotationIds.map(userAnnotation) },
      content: [{ type: 'baseBlock', attrs: { id: `i${index}` }, content: text ? [{ type: 'text', text }] : [] }],
    })),
  });
  return {
    write,
    edit: async (oldString: string, newString: string) => WorkspaceEditFileResultSchema.parse(JSON.parse(
      await editor.run({ locator, old_string: oldString, new_string: newString }, context),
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

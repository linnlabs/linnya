import { afterEach, expect, it } from 'vitest';
import {
  encodeMarkdownAnnotationComment,
  MarkdownAnnotationsSchema,
  WorkspaceEditFileResultSchema,
  WorkspaceReadFileResultSchema,
  WorkspaceWriteFileResultSchema,
  type MarkdownAnnotation,
} from '@app/schemas';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { createProjectLifecycle } from 'src/domains/projects';
import { attachCitationSequence } from 'src/domains/citation';
import { MarkdownDocumentService, PendingRevisionApplyService } from 'src/domains/markdown';
import type { ToolContext } from 'src/tools/types';
import { ReadFileTool } from 'src/tools/workspace/read_file/ReadFileTool';
import { WriteFileTool } from 'src/tools/workspace/write_file/WriteFileTool';
import { EditFileTool } from 'src/tools/workspace/edit_file/EditFileTool';

const locator = 'workspace:/note.md';
const databases: DatabaseService[] = [];
afterEach(() => { databases.splice(0).forEach(database => database.close()); });

function userAnnotation(id: string): MarkdownAnnotation {
  return {
    id, content: `用户批注 ${id}`, author: 'User', state: 'confirmed',
    createdAt: '2026-09-04T00:00:00.000Z', updatedAt: '2026-09-04T00:00:00.000Z',
    resolvedAt: null, replies: [], meta: { source: 'manual' },
  };
}

const comment = (id: string) => encodeMarkdownAnnotationComment(userAnnotation(id));
const annotated = (text: string, id: string) => `${text}\n\n${comment(id)}`;

/** 正文块的编号固定为 b0、b1…；第二项是用户写在该段上的批注编号。 */
async function setup(paragraphs: ReadonlyArray<readonly [text: string, annotationId?: string]>) {
  const database = new DatabaseService(':memory:');
  databases.push(database);
  database.initialize();
  const db = database.getDb();
  const projectId = createProjectLifecycle(db).create({ name: 'Deleted block annotations' });
  const context: ToolContext = {
    databaseService: database, workspaceService: new WorkspaceService(db),
    workspaceProjectId: projectId, conversationId: 'deleted-block-annotations',
  };
  attachCitationSequence(context, { offset: 0 });
  const reader = new ReadFileTool();
  const writer = new WriteFileTool();
  const editor = new EditFileTool();
  const write = async (content: string) =>
    WorkspaceWriteFileResultSchema.parse(JSON.parse(await writer.run({ locator, content }, context)));
  const { data: { documentId } } = await write('占位');
  const store = new MarkdownDocumentService(db);
  store.updateDocument(documentId, {
    type: 'doc',
    content: paragraphs.map(([text, annotationId], index) => ({
      type: 'rootBlock',
      attrs: { id: `b${index}`, annotations: annotationId ? [userAnnotation(annotationId)] : [] },
      content: [{ type: 'baseBlock', attrs: { id: `i${index}` }, content: text ? [{ type: 'text', text }] : [] }],
    })),
  });
  return {
    write,
    edit: async (oldString: string, newString: string) => WorkspaceEditFileResultSchema.parse(JSON.parse(
      await editor.run({ locator, old_string: oldString, new_string: newString }, context),
    )),
    read: async () => WorkspaceReadFileResultSchema.parse(JSON.parse(await reader.run({ locator }, context))).observation,
    document: () => store.getDocument(documentId),
    /** 每段的编号与其上的批注编号，按文档顺序。 */
    annotations: () => store.getDocument(documentId).content.map(root => [
      root.attrs?.id,
      MarkdownAnnotationsSchema.parse(root.attrs?.annotations ?? []).map(annotation => annotation.id),
    ]),
    pending: () => store.getPendingRevisions(documentId)
      .map(row => [row.target_block_id, row.operation, row.new_markdown, row.revision]),
    decide: async (mode: 'accept' | 'reject') => {
      const version = store.getLatestVersion(documentId);
      if (!version) throw new Error('Missing document version');
      await new PendingRevisionApplyService(store).commitEditorRevision({
        documentId, expectedVersionNumber: version.version_number,
        expectedPending: store.getPendingRevisions(documentId).map(({ id, revision }) => ({ id, revision })),
        baseline: store.getDocument(documentId), decision: { mode },
      });
    },
  };
}

it.each([
  { name: '首段', target: `${annotated('Beta', 'b')}\n\nGamma`, deleted: ['b0'], kept: [['b1', ['b']], ['b2', []]] },
  { name: '中间段', target: `${annotated('Alpha', 'a')}\n\nGamma`, deleted: ['b1'], kept: [['b0', ['a']], ['b2', []]] },
  { name: '连续多段', target: 'Gamma', deleted: ['b0', 'b1'], kept: [['b2', []]] },
])('Agent 删除$name：批注随段落等待用户决定，拒绝时原样恢复，接受时一起消失', async ({ target, deleted, kept }) => {
  const doc = await setup([['Alpha', 'a'], ['Beta', 'b'], ['Gamma']]);
  const original = doc.document();
  const receipt = await doc.write(target);
  expect(doc.pending().map(([id, operation]) => [id, operation])).toEqual(deleted.map(id => [id, 'delete']));
  expect(doc.document()).toEqual(original);
  // 批注还没有删除，回执不能宣称已删；删除提议本身仍是一次有效修改。
  expect(receipt.observation).not.toContain('批注');
  expect(receipt.observation).toContain(`当前正文修订 ${deleted.length} 块待确认`);

  await doc.decide('reject');
  expect(doc.document()).toEqual(original);

  await doc.write(target);
  await doc.decide('accept');
  expect(doc.annotations()).toEqual(kept);
});

it.each([
  { name: '末段', paragraphs: [['Alpha'], ['Beta', 'b']] as const, target: 'Alpha', kept: [['b0', []]] },
  { name: '空段落', paragraphs: [['Alpha'], ['', 'e'], ['Gamma']] as const, target: 'Alpha\n\nGamma', kept: [['b0', []], ['b2', []]] },
])('Agent 删除带批注的$name：拒绝后批注仍在，接受后不留残余', async ({ paragraphs, target, kept }) => {
  const doc = await setup(paragraphs);
  const original = doc.document();
  await doc.write(target);
  expect(doc.document()).toEqual(original);
  await doc.decide('reject');
  expect(doc.document()).toEqual(original);
  await doc.write(target);
  await doc.decide('accept');
  expect(doc.annotations()).toEqual(kept);
});

it('段落待确认删除时继续编辑别处：当前稿不再出现该段和批注，后续写入不删批注也不报错', async () => {
  const doc = await setup([['Alpha', 'a'], ['Beta', 'b'], ['Gamma']]);
  const original = doc.document();
  await doc.edit(`${annotated('Alpha', 'a')}\n\n`, '');
  const current = await doc.read();
  expect(current).not.toContain('Alpha');
  expect(current).not.toContain('用户批注 a');
  expect(current).toContain('用户批注 b');

  await doc.edit('Gamma', 'Gamma 改写');
  expect(doc.pending().map(([id, operation]) => [id, operation])).toEqual([['b0', 'delete'], ['b2', 'update']]);
  expect(doc.document()).toEqual(original);
  await doc.decide('reject');
  expect(doc.document()).toEqual(original);
});

it('重复写入同一份删除后的全文不算修改，也不推进已有提议', async () => {
  const doc = await setup([['Alpha', 'a'], ['Beta']]);
  await doc.write('Beta');
  const pending = doc.pending();
  const repeated = await doc.write('Beta');
  expect(repeated.observation).toContain('本次规范化后正文和批注无变化');
  expect(doc.pending()).toEqual(pending);
  expect(doc.annotations()).toEqual([['b0', ['a']], ['b1', []]]);
});

it('待确认删除的段落被 Agent 写回或换成新内容时，批注仍在原段落上', async () => {
  const doc = await setup([['Alpha', 'a'], ['Beta']]);
  const original = doc.document();
  await doc.write('Beta');
  // 当前稿没有给 Agent 看过这条批注，写回时缺少它不代表要求删除。
  const restored = await doc.write('Alpha\n\nBeta');
  expect(restored.observation).toContain('已撤回 1 块正文修订');
  expect(doc.pending()).toEqual([]);
  expect(doc.document()).toEqual(original);

  await doc.write('Beta');
  await doc.write('新的开头\n\nBeta');
  expect(doc.pending().map(([id, operation, markdown]) => [id, operation, markdown])).toEqual([['b0', 'update', '新的开头']]);
  expect(doc.document()).toEqual(original);
  await doc.decide('reject');
  expect(doc.document()).toEqual(original);
});

it('移动段落表现为删旧加新：批注留在旧段落上，把批注一起搬到新位置则整次拒绝且不改文档', async () => {
  const doc = await setup([['Alpha', 'a'], ['Beta'], ['Gamma']]);
  const original = doc.document();
  await expect(doc.write(`Beta\n\nGamma\n\n${annotated('Alpha', 'a')}`)).rejects.toThrow('不能在接受前承载批注');
  expect(doc.document()).toEqual(original);
  expect(doc.pending()).toEqual([]);

  await doc.write('Beta\n\nGamma\n\nAlpha');
  expect(doc.annotations().slice(0, 3)).toEqual([['b0', ['a']], ['b1', []], ['b2', []]]);
  expect(doc.pending().map(([, operation]) => operation).sort()).toEqual(['delete', 'insert']);
  await doc.decide('reject');
  expect(doc.document()).toEqual(original);
});

it('同一次写入里只立即删除保留段落上去掉的批注，回执只计这一条', async () => {
  const doc = await setup([['Alpha', 'a'], ['Beta', 'b'], ['Gamma']]);
  const receipt = await doc.write('Beta\n\nGamma');
  expect(doc.annotations()).toEqual([['b0', ['a']], ['b1', []], ['b2', []]]);
  expect(receipt.observation).toContain('批注 1 条已删除');
});

it('撤掉尚未接受的新增段落时没有可拒绝的删除，段落上的批注随段落立即移除并计入回执', async () => {
  const doc = await setup([['Alpha']]);
  await doc.write('Alpha\n\n新增段落');
  await doc.write('Alpha\n\n新增段落\n\n<!-- 补充来源 -->');
  const receipt = await doc.write('Alpha');
  expect(doc.pending()).toEqual([]);
  expect(doc.annotations()).toEqual([['b0', []]]);
  expect(receipt.observation).toContain('批注 1 条已删除');
});

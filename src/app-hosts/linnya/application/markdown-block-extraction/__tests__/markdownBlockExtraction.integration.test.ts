import { RunIdSchema } from '@linnlabs/linnkit/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { InlineDocumentReferenceAttrsSchema, type JsonValue, type MarkdownBlockExtractionCommit } from '@app/schemas';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { createProjectLifecycle } from 'src/domains/projects';
import { createMarkdownReadDatabase, readMarkdownVfsContent, PendingRevisionApplyService } from 'src/domains/markdown';
import { createDocumentReferenceOperations } from 'src/domains/document-references';
import { readWorkspaceDocumentIdentity } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { createMarkdownDocumentStore } from '../../markdown-image-assets';
import { getMarkdownDocumentReferenceRuntime } from '../../markdown-document-references';
import { createWorkspaceDocumentFileWriteProviderResolver } from '../../../adapters/document-file-write/createWorkspaceDocumentFileWriteProviderResolver';
import { extractMarkdownBlocks, previewMarkdownBlockExtraction, type ExtractionPorts } from '..';

const context = { conversationId: 'extraction-conversation', runId: RunIdSchema.parse('run-1') };
let database: DatabaseService;
beforeEach(() => { database = new DatabaseService(':memory:'); database.initialize(); });
afterEach(() => { vi.restoreAllMocks(); database.close(); });

type Inline = JsonValue;
const text = (value: string): Inline => ({ type: 'text', text: value });
const ref = (documentId: string, referenceId: string, blockId?: string): Inline =>
  ({ type: 'documentReference', attrs: { documentId, referenceId, ...(blockId ? { blockId } : {}) } });
const root = (id: string, block: JsonValue, attrs: Record<string, JsonValue> = {}): JsonValue => ({ type: 'rootBlock', attrs: { id, ...attrs }, content: [block] });
const heading = (id: string, level: number, value: string) => root(id, { type: 'headingBlock', attrs: { id: `${id}-h`, level }, content: [text(value)] });
const para = (id: string, ...inline: Inline[]) => root(id, { type: 'baseBlock', attrs: { id: `${id}-p`, blockType: 'base' }, content: inline });
const image = (id: string) => root(id, {
  type: 'imageBlock',
  attrs: { id: `${id}-img`, blockType: 'image', src: 'media://load/doc-image/c291cmNlL3BpYy5wbmc', alt: '', title: '', caption: '报价单', assetId: null, width: null, height: null, alignment: 'center', uploadedAt: null },
});
const annotation = { id: 'annotation-1', content: '交期要再核对', author: '我', state: 'confirmed', createdAt: '2026-12-06T08:00:00.000Z', updatedAt: '2026-12-06T08:00:00.000Z', resolvedAt: null, replies: [], meta: { source: 'manual' } };

/**
 * 原文“供应商访谈纪要”：一、背景（含小节“对比”、一张图、一条批注）之后是二、结论，结论下也有一个叫“对比”的小节。
 * 周报引用了背景这一节、背景里的一段、结论下的同名小节和整篇原文；原文结论里也引用了背景这一节。
 */
function fixture() {
  const db = database.getDb();
  const workspace = new WorkspaceService(db);
  const projectId = createProjectLifecycle(db).create({ name: '采购' });
  const folderId = workspace.createFolder(projectId, '笔记', null);
  const store = createMarkdownDocumentStore(db);
  const node = (name: string) => workspace.createDocument(projectId, name, null);
  const source = node('供应商访谈纪要'), weekly = node('采购周报');
  store.createDocument(source, { type: 'doc', content: [
    heading('r-title', 1, '供应商访谈纪要'),
    heading('r-bg', 2, '一、背景'),
    root('r-p1', { type: 'baseBlock', attrs: { id: 'r-p1-p', blockType: 'base' }, content: [text('访谈了三家供应商。')] }, { annotations: [annotation] }),
    heading('r-cmp1', 3, '对比'),
    para('r-p2', text('北辰最便宜，见上文 '), ref(source, 'in-1', 'r-p1'), text('，结论见 '), ref(source, 'in-2', 'r-end')),
    image('r-img'),
    heading('r-end', 2, '二、结论'),
    heading('r-cmp2', 3, '对比'),
    para('r-p3', text('选北辰，理由见 '), ref(source, 'self-1', 'r-bg'), text('。')),
  ] });
  store.createDocument(weekly, { type: 'doc', content: [
    para('w-1', text('背景见 '), ref(source, 'w-bg', 'r-bg'), text('。')),
    para('w-2', text('报价 '), ref(source, 'w-p2', 'r-p2'), text('。')),
    para('w-3', text('结论里的对比 '), ref(source, 'w-cmp2', 'r-cmp2'), text('，全文 '), ref(source, 'w-all'), text('。')),
  ] });
  const publisher = { publish: vi.fn() };
  const ports: ExtractionPorts = {
    publisher,
    workspace: {
      listFolderIds: id => workspace.listFolders(id).map(folder => folder.id),
      createAvailableSiblingName: params => workspace.createAvailableSiblingName(params),
      createMarkdownNode: params => workspace.createDocument(params.projectId, params.name, params.parentId, 'document'),
    },
  };
  const request = { projectId, documentId: source, blockId: 'r-bg' };
  const preview = () => previewMarkdownBlockExtraction(db, request);
  const extract = (overrides: Partial<MarkdownBlockExtractionCommit> = {}) => {
    const ready = preview();
    if (ready.status !== 'ready') throw new Error(`预览未就绪：${ready.status}`);
    return extractMarkdownBlocks(db, {
      ...request, name: ready.suggestedName, parentFolderId: folderId, keep: 'reference',
      expectedVersionNumber: ready.expectedVersionNumber, expectedPending: ready.expectedPending, ...overrides,
    }, ports);
  };

  /** Agent 先读后改整篇，改写进入待接受修订。 */
  async function agentEdit(documentId: string, name: string, edit: (body: string) => string) {
    const read = readMarkdownVfsContent({ db: createMarkdownReadDatabase(db), documentId });
    if (!read) throw new Error(`读不到 ${name}`);
    getMarkdownDocumentReferenceRuntime(db).registerBindings({ readerId: JSON.stringify([context.conversationId, context.runId]), sourceDocumentId: documentId, ...read.metadata.documentReferences });
    const writer = createWorkspaceDocumentFileWriteProviderResolver({ db, context })('document');
    if (!writer) throw new Error('Markdown writer missing');
    await writer.write({ identity: { documentId, documentName: name, documentType: 'document', projectId, path: `/${name}.md`, inode: `workspace:${documentId}` }, operation: 'write', content: edit(read.text) });
  }
  const nodeCount = () => Number(db.prepare('SELECT COUNT(*) AS n FROM workspace_nodes').pluck().get());
  return { db, store, projectId, folderId, source, weekly, publisher, preview, extract, agentEdit, nodeCount, workspace };
}

type Json = { [key: string]: JsonValue };
const object = (value: JsonValue | undefined): Json => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('不是对象');
  return value;
};
const roots = (doc: unknown): Json[] => {
  const content = object(JSON.parse(JSON.stringify(doc))).content;
  if (!Array.isArray(content)) throw new Error('缺少正文');
  return content.map(value => object(value));
};
const rootId = (value: Json) => String(object(value.attrs).id);
function references(value: JsonValue): Array<{ referenceId: string; documentId: string; blockId: string | null }> {
  const node = typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
  if (!node) return [];
  const own = node.type === 'documentReference' ? [InlineDocumentReferenceAttrsSchema.parse(node.attrs)].map(attrs => ({ referenceId: attrs.referenceId, documentId: attrs.documentId, blockId: attrs.blockId ?? null })) : [];
  return [...own, ...(Array.isArray(node.content) ? node.content.flatMap(references) : [])];
}

it('抽出一节：块、图片、批注换新身份搬进新笔记；指向这一节和其中段落的引用改指新笔记里对应的块，同名小节和整篇引用不动，原处留一个引用', () => {
  const f = fixture();
  expect(f.preview()).toMatchObject({
    status: 'ready', kind: 'section', label: '一、背景', endBefore: '二、结论', blockCount: 5, subsections: ['对比'],
    suggestedName: '背景', referenceCount: 3, annotationCount: 1,
  });

  const result = f.extract();
  if (result.status !== 'extracted') throw new Error(`未抽出：${result.status}`);
  const noteId = result.documentId;
  expect(readWorkspaceDocumentIdentity(f.db, noteId)).toMatchObject({ name: '背景', projectId: f.projectId, deletedAt: null });
  expect(f.db.prepare('SELECT parent_id FROM workspace_nodes WHERE id = ?').pluck().get(noteId)).toBe(f.folderId);

  // 新笔记：五个块按原顺序，根块和块内节点都是新 ID；批注和图片跟着走。
  const note = roots(f.store.getDocument(noteId));
  expect(note).toHaveLength(5);
  const [bg, p1, , p2, img] = note;
  expect(note.map(rootId).some(id => id.startsWith('r-'))).toBe(false);
  expect(object(p1.attrs).annotations).toEqual([annotation]);
  // 批注搬去了新笔记，原文的评论列表里不再留一份“内容已删除”。
  expect(f.db.prepare('SELECT count(*) FROM document_comments').pluck().get()).toBe(0);
  expect(JSON.stringify(img)).toContain('报价单');
  expect(JSON.stringify(img)).not.toContain('r-img-img');
  // 段落里指向本节内的引用改指新笔记，指向结论的仍指原文；出现位置 ID 都是新的。
  expect(references(p2).map(({ documentId, blockId }) => ({ documentId, blockId }))).toEqual([
    { documentId: noteId, blockId: rootId(p1) }, { documentId: f.source, blockId: 'r-end' },
  ]);
  expect(references(p2).map(item => item.referenceId)).not.toContain('in-1');

  // 原文：标题后是指向新笔记的一段，后面的结论原样保留；结论里引用背景的那处改指新笔记。
  const source = roots(f.store.getDocument(f.source));
  expect(source.map(rootId).slice(0, 1)).toEqual(['r-title']);
  expect(references(source[1])).toEqual([expect.objectContaining({ documentId: noteId, blockId: null })]);
  expect(source.slice(2).map(rootId)).toEqual(['r-end', 'r-cmp2', 'r-p3']);
  expect(references(source[4])).toEqual([expect.objectContaining({ documentId: noteId, blockId: rootId(bg) })]);

  // 周报：背景这一节和其中一段改指新笔记；结论下的同名小节和整篇原文不动，引用身份也不变。
  const weekly = roots(f.store.getDocument(f.weekly)).flatMap(references);
  expect(weekly).toEqual([
    expect.objectContaining({ documentId: noteId, blockId: rootId(bg) }),
    expect.objectContaining({ documentId: noteId, blockId: rootId(p2) }),
    { referenceId: 'w-cmp2', documentId: f.source, blockId: 'r-cmp2' },
    { referenceId: 'w-all', documentId: f.source, blockId: null },
  ]);

  // 引用索引同事务更新：新笔记被原文和周报引用；周报对原文只剩两处。
  const operations = createDocumentReferenceOperations(f.db, { read: id => readWorkspaceDocumentIdentity(f.db, id) });
  expect(new Set(operations.listBacklinks(noteId).map(link => link.sourceDocumentId))).toEqual(new Set([f.source, f.weekly, noteId]));
  expect(operations.listBacklinks(f.source).filter(link => link.sourceDocumentId === f.weekly)).toHaveLength(2);
  expect(f.publisher.publish).toHaveBeenCalledWith(expect.objectContaining({ type: 'workspace.document.updated', documentId: f.source }));
  expect(f.publisher.publish).toHaveBeenCalledWith(expect.objectContaining({ type: 'workspace.document.updated', documentId: f.weekly }));
});

it('选一段只抽这一段；什么都不留时原处直接去掉；抽走的是全部正文时不让抽', () => {
  const f = fixture();
  const result = f.extract({ blockId: 'r-p3', name: '选北辰', parentFolderId: null, keep: 'nothing' });
  expect(result.status).toBe('extracted');
  expect(roots(f.store.getDocument(f.source)).map(rootId)).toEqual(['r-title', 'r-bg', 'r-p1', 'r-cmp1', 'r-p2', 'r-img', 'r-end', 'r-cmp2']);

  const single = f.workspace.createDocument(f.projectId, '单节', null);
  f.store.createDocument(single, { type: 'doc', content: [heading('s-1', 2, '只有一节'), para('s-2', text('正文。'))] });
  expect(previewMarkdownBlockExtraction(f.db, { projectId: f.projectId, documentId: single, blockId: 's-1' }))
    .toEqual({ status: 'blocked', blocker: { reason: 'whole_document' } });
});

it('原文在预览后又被改过、名字重复、文件夹已删除时什么都不改；有涉及这一节的待处理修订时先让用户处理', async () => {
  const f = fixture();
  const before = { nodes: f.nodeCount(), source: JSON.stringify(f.store.getDocument(f.source)), weekly: JSON.stringify(f.store.getDocument(f.weekly)) };
  const unchanged = () => {
    expect(f.nodeCount()).toBe(before.nodes);
    expect(JSON.stringify(f.store.getDocument(f.source))).toBe(before.source);
    expect(JSON.stringify(f.store.getDocument(f.weekly))).toBe(before.weekly);
  };

  expect(f.extract({ expectedVersionNumber: 99 })).toEqual({ status: 'changed' });
  f.workspace.createDocument(f.projectId, '背景', f.folderId);
  before.nodes += 1;
  expect(f.extract()).toEqual({ status: 'name_taken' });
  expect(f.extract({ name: '/背景/' })).toEqual({ status: 'name_taken' });
  expect(f.extract({ parentFolderId: 'missing-folder' })).toEqual({ status: 'folder_unavailable' });
  expect(f.publisher.publish).not.toHaveBeenCalled();
  unchanged();

  // 周报里引用背景的那一段有 Agent 的修订：接受时会把旧引用原样写回，先让用户处理。
  await f.agentEdit(f.weekly, '采购周报', body => body.replace('背景见', '背景请看'));
  expect(f.preview()).toEqual({ status: 'blocked', blocker: { reason: 'referencing_pending_revision', documentId: f.weekly, title: '采购周报' } });
  // 要抽的段落里有修订。
  await f.agentEdit(f.source, '供应商访谈纪要', body => body.replace('访谈了三家供应商。', '访谈了四家供应商。'));
  expect(f.preview()).toEqual({ status: 'blocked', blocker: { reason: 'pending_revision' } });
});

it('名称带路径分隔符时换成“-”后建出笔记，不误报成重名', () => {
  const f = fixture();
  const result = f.extract({ name: '背景/对比' });
  if (result.status !== 'extracted') throw new Error(`未抽出：${result.status}`);
  expect(readWorkspaceDocumentIdentity(f.db, result.documentId)).toMatchObject({ name: '背景-对比' });
});

it('写到一半失败时整次回滚：不留新笔记，原文、别处引用和引用索引都是抽出前的样子', () => {
  const f = fixture();
  const before = { nodes: f.nodeCount(), source: JSON.stringify(f.store.getDocument(f.source)), weekly: JSON.stringify(f.store.getDocument(f.weekly)) };
  const commit = PendingRevisionApplyService.prototype.commitEditorBaseline;
  let calls = 0;
  // 原文已经写进去之后，改写周报这一步失败。
  vi.spyOn(PendingRevisionApplyService.prototype, 'commitEditorBaseline').mockImplementation(function (this: PendingRevisionApplyService, ...args) {
    calls += 1;
    if (calls === 2) throw new Error('模拟写入失败');
    return commit.apply(this, args);
  });
  expect(() => f.extract()).toThrow('模拟写入失败');
  expect(calls).toBe(2);
  expect(f.nodeCount()).toBe(before.nodes);
  expect(JSON.stringify(f.store.getDocument(f.source))).toBe(before.source);
  expect(JSON.stringify(f.store.getDocument(f.weekly))).toBe(before.weekly);
  const operations = createDocumentReferenceOperations(f.db, { read: id => readWorkspaceDocumentIdentity(f.db, id) });
  expect(operations.listBacklinks(f.source).filter(link => link.sourceDocumentId === f.weekly)).toHaveLength(4);
  expect(f.publisher.publish).not.toHaveBeenCalled();
});

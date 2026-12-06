import { RunIdSchema } from '@linnlabs/linnkit/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DocumentBacklinkOccurrences } from '@app/schemas';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { createProjectLifecycle } from 'src/domains/projects';
import { createMarkdownReadDatabase, readMarkdownVfsContent, PendingRevisionApplyService } from 'src/domains/markdown';
import { collectMarkdownDocumentReferences } from 'src/domains/markdown/features/document-references';
import { createMarkdownDocumentStore } from '../../markdown-image-assets';
import { getMarkdownDocumentReferenceRuntime } from '../../markdown-document-references';
import { createWorkspaceDocumentFileCreateProviderResolver } from '../../../adapters/document-file-create/createWorkspaceDocumentFileCreateProviderResolver';
import { createWorkspaceDocumentFileWriteProviderResolver } from '../../../adapters/document-file-write/createWorkspaceDocumentFileWriteProviderResolver';
import { linkDocumentMention, readDocumentBacklinkOccurrences } from '..';

const context = { conversationId: 'backlinks-conversation', runId: RunIdSchema.parse('run-1') };
const link = `[供应商访谈纪要.md](workspace:/${encodeURIComponent('供应商访谈纪要.md')})`;
let database: DatabaseService;
beforeEach(() => { database = new DatabaseService(':memory:'); database.initialize(); });
afterEach(() => database.close());

/** 三篇来源、五个位置：周报里一处正式引用和一处只写了名字；复盘里两处正式引用；汇报草稿里 Agent 提议新增一处。 */
async function fixture() {
  const db = database.getDb();
  const workspace = new WorkspaceService(db);
  const projectId = createProjectLifecycle(db).create({ name: '采购' });
  const creator = createWorkspaceDocumentFileCreateProviderResolver({ db, context, workspaceService: workspace })('target.md');
  const writer = createWorkspaceDocumentFileWriteProviderResolver({ db, context })('document');
  if (!creator || !writer) throw new Error('Markdown providers missing');
  const markdownWriter = writer;
  const create = async (name: string, content: string) => (await creator.create({ projectId, parentPath: '/', name, content })).documentId;
  const target = await create('供应商访谈纪要.md', '# 供应商访谈纪要\n\n## 一、背景\n\n访谈了三家供应商。');
  const weekly = await create('采购周报.md', `# 采购周报\n\n## 本周结论\n\n三家报价已经复核。首选北辰材料，Delta Supply 作为加急备选。原话出处 ${link}，以访谈为准。\n\n## 风险\n\n上次的供应商访谈纪要里说北辰交期偏长，要再问一次。`);
  const review = await create('三月复盘.md', `# 三月复盘\n\n## 供应商\n\n交期数据引自 ${link}，Delta 最短 10 天。\n\n## 风险\n\n北辰的批量交期见 ${link}，需要提前下单。`);
  const draft = await create('季度汇报草稿.md', '# 季度汇报草稿\n\n## 采购\n\n本季度供应商选择参考了供应商访谈纪要。');
  const store = createMarkdownDocumentStore(db);
  const publisher = { publish: vi.fn() };

  /** Agent 先读后改整篇：读到的引用以链接出现，改写只进待接受修订。 */
  async function agentEdit(documentId: string, name: string, edit: (text: string) => string) {
    const read = readMarkdownVfsContent({ db: createMarkdownReadDatabase(db), documentId });
    if (!read) throw new Error(`读不到 ${name}`);
    getMarkdownDocumentReferenceRuntime(db).registerBindings({ readerId: JSON.stringify([context.conversationId, context.runId]), sourceDocumentId: documentId, ...read.metadata.documentReferences });
    const identity = { documentId, documentName: name, documentType: 'document', projectId, path: `/${name}`, inode: `workspace:${documentId}` };
    await markdownWriter.write({ identity, operation: 'write', content: edit(read.text) });
  }
  function decide(documentId: string, mode: 'accept' | 'reject') {
    const version = store.getLatestVersion(documentId);
    if (!version) throw new Error('缺少版本');
    return new PendingRevisionApplyService(store).commitEditorRevision({
      documentId, expectedVersionNumber: version.version_number,
      expectedPending: store.getPendingRevisions(documentId).map(({ id, revision }) => ({ id, revision })),
      baseline: store.getDocument(documentId), decision: { mode },
    });
  }
  const list = () => readDocumentBacklinkOccurrences(db, { projectId, documentId: target });
  return { db, projectId, target, weekly, review, draft, store, publisher, agentEdit, decide, list };
}

const rows = (result: DocumentBacklinkOccurrences) => result.references.map(row => ({
  source: row.sourceTitle, state: row.state, section: row.section, removal: row.pendingRemoval,
  text: row.context ? `${row.context.before}[${row.context.hit}]${row.context.after}` : null,
}));
const mentionRows = (result: DocumentBacklinkOccurrences) => result.mentions.map(row => ({
  source: row.sourceTitle, section: row.section, linkable: row.linkable, text: `${row.context.before}[${row.context.hit}]${row.context.after}`,
}));

it('被引用按每一处列出：正式引用带所在小节和前后一句，Agent 提议的新增单列待接受、提议删掉的标出，写了名字没建引用的列为可能提及', async () => {
  const f = await fixture();
  await f.agentEdit(f.review, '三月复盘.md', text => text.replace(/北辰的批量交期见 \[[^\]]+\]\([^)]+\)/u, '北辰的批量交期偏长'));
  await f.agentEdit(f.draft, '季度汇报草稿.md', text => text.replace('本季度供应商选择参考了供应商访谈纪要。', `本季度供应商选择的依据见 ${link}。`));

  const result = f.list();
  expect(result.documentCount).toBe(3);
  expect(result.mentionPhrase).toBe('供应商访谈纪要');
  expect(rows(result)).toEqual(expect.arrayContaining([
    { source: '采购周报.md', state: 'confirmed', section: '本周结论', removal: false, text: '…首选北辰材料，Delta Supply 作为加急备选。原话出处 [供应商访谈纪要.md]，以访谈为准。' },
    { source: '三月复盘.md', state: 'confirmed', section: '供应商', removal: false, text: '交期数据引自 [供应商访谈纪要.md]，Delta 最短 10 天。' },
    { source: '三月复盘.md', state: 'confirmed', section: '风险', removal: true, text: '北辰的批量交期见 [供应商访谈纪要.md]，需要提前下单。' },
    { source: '季度汇报草稿.md', state: 'pending', section: '采购', removal: false, text: '本季度供应商选择的依据见 [供应商访谈纪要.md]。' },
  ]));
  expect(result.references).toHaveLength(4);
  // 按来源文档名排列。
  expect(mentionRows(result)).toEqual([
    { source: '采购周报.md', section: '风险', linkable: true, text: '上次的[供应商访谈纪要]里说北辰交期偏长，要再问一次。' },
    // 草稿那一段有 Agent 的修订，不能直接设为引用。
    { source: '季度汇报草稿.md', section: '采购', linkable: false, text: '本季度供应商选择参考了[供应商访谈纪要]。' },
  ]);

  // 接受新增、拒绝删除后，计数与状态跟着变：新增转为正式，删除标记撤掉，那处提及随原文一起被替换掉。
  await f.decide(f.draft, 'accept');
  await f.decide(f.review, 'reject');
  const settled = f.list();
  expect(settled.references.map(row => [row.sourceTitle, row.state, row.pendingRemoval])).toEqual(expect.arrayContaining([
    ['季度汇报草稿.md', 'confirmed', false], ['三月复盘.md', 'confirmed', false], ['三月复盘.md', 'confirmed', false], ['采购周报.md', 'confirmed', false],
  ]));
  expect(settled.mentions.map(row => row.sourceTitle)).toEqual(['采购周报.md']);
});

it('设为引用：把那处文字换成引用并广播文档变化，列表里它从可能提及转为正式引用；有修订的段落和过期的位置不改正文', async () => {
  const f = await fixture();
  await f.agentEdit(f.draft, '季度汇报草稿.md', text => text.replace('本季度供应商选择参考了供应商访谈纪要。', `本季度供应商选择的依据见 ${link}。`));
  const [mention, blocked] = f.list().mentions;
  const request = (row: typeof mention) => ({ projectId: f.projectId, documentId: f.target, sourceDocumentId: row.sourceDocumentId, blockId: row.blockId, ordinal: row.ordinal });

  await expect(linkDocumentMention(f.db, request(blocked), f.publisher)).resolves.toEqual({ status: 'pending_revision' });
  await expect(linkDocumentMention(f.db, { ...request(mention), ordinal: 3 }, f.publisher)).resolves.toEqual({ status: 'mention_changed' });
  expect(f.publisher.publish).not.toHaveBeenCalled();

  await expect(linkDocumentMention(f.db, request(mention), f.publisher)).resolves.toEqual({ status: 'linked' });
  expect(f.publisher.publish).toHaveBeenCalledWith(expect.objectContaining({ type: 'workspace.document.updated', documentId: f.weekly, source: 'user' }));
  expect(collectMarkdownDocumentReferences(f.store.getDocument(f.weekly)).filter(reference => reference.targetDocumentId === f.target)).toHaveLength(2);
  const after = f.list();
  expect(rows(after).filter(row => row.source === '采购周报.md')).toContainEqual({
    source: '采购周报.md', state: 'confirmed', section: '风险', removal: false, text: '上次的[供应商访谈纪要.md]里说北辰交期偏长，要再问一次。',
  });
  expect(after.mentions.map(row => row.sourceTitle)).toEqual(['季度汇报草稿.md']);
});

it('来源移出项目或删除后整条不再出现，不留正文片段；目标本身移出项目时什么都不给', async () => {
  const f = await fixture();
  const other = createProjectLifecycle(f.db).create({ name: '其他' });
  f.db.prepare('UPDATE workspace_nodes SET project_id = ? WHERE id = ?').run(other, f.review);
  f.db.prepare('UPDATE workspace_nodes SET deleted_at = ? WHERE id = ?').run(Date.now(), f.weekly);
  const result = f.list();
  expect(JSON.stringify(result)).not.toContain('交期');
  expect(result.references).toEqual([]);
  expect(result.mentions.map(row => row.sourceTitle)).toEqual(['季度汇报草稿.md']);
  await expect(linkDocumentMention(f.db, { projectId: f.projectId, documentId: f.target, sourceDocumentId: f.weekly, blockId: 'any', ordinal: 0 }, f.publisher)).resolves.toEqual({ status: 'unavailable' });

  f.db.prepare('UPDATE workspace_nodes SET project_id = ? WHERE id = ?').run(other, f.target);
  expect(f.list()).toEqual({ documentCount: 0, references: [], mentions: [], mentionPhrase: null, mentionsTruncated: false });
});

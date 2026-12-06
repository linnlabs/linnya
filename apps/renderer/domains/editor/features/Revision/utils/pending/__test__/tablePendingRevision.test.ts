// @vitest-environment jsdom
import { Editor, type JSONContent } from '@tiptap/core';
import { createPinia, setActivePinia } from 'pinia';
import { ref } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MarkdownRevisionCommitSchema, type MarkdownRevisionSnapshot } from '@app/schemas';
import { importMarkdownToDocJson } from 'src/domains/markdown';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';

vi.hoisted(() => Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} }));
const mocks = vi.hoisted(() => ({ read: vi.fn(), commit: vi.fn() }));
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: { 'read-document': mocks.read, 'commit-markdown-revision': mocks.commit } }));
vi.mock('../../../../../../../shared/services/markdownService', () => ({ parseMarkdown: vi.fn(), parseMarkdownToBlocksByStreaming: vi.fn() }));
vi.mock('../../../../../services/markdownRuntime/parser', async () => {
  const { parseMarkdownToBlocksInNode } = await import('src/domains/markdown/features/normalization');
  return { parseMarkdownToBlockEvents: parseMarkdownToBlocksInNode };
});

import { getAllExtensions } from '../../../../../core/extensionRegistry';
import { beginMarkdownDocumentSession, loadMarkdownDocumentSession } from '../../../../document-session';
import { useRevisionStore } from '../../../useRevisionStore';
import { readRevisionIndicatorSummary } from '../../../readModel';
import { getRevisionState } from '../../../store/revisionState';
import { stripRevisionRoot } from '../../../functions/revisionProjectionBaseline';
import { markdownSerializer } from '../../../../../services/markdownConversion';

const editors: Editor[] = [];
const BASELINE_TABLE = [
  '| 模块 | 现状 | 缺口 |',
  '| --- | --- | --- |',
  '| 文档数据库 | SQLite 与文件存储 | 保持 |',
  '| 审阅 | 待定修订与批注 | 没有统一入口 |',
  '| 自动化 | 没有调度器 | 由外部触发 |',
].join('\n');
// 只改第二、三行各一格，表头与第一行不动。
const PROPOSED_TABLE = BASELINE_TABLE
  .replace('没有统一入口', '侧栏已显示运行状态')
  .replace('没有调度器', '已有定时任务');

function createEditor() {
  setActivePinia(createPinia());
  const editor = new Editor({
    extensions: getAllExtensions({ layoutManagerInstance: ref(null), findReplaceStore: null }),
    content: { type: 'doc', content: [{ type: 'rootBlock', attrs: { id: 'placeholder' }, content: [{ type: 'baseBlock', attrs: { id: 'placeholder-content', blockType: 'base' } }] }] },
  });
  editors.push(editor);
  return editor;
}

async function importDocument(markdown: string): Promise<JSONContent> {
  const imported = (await importMarkdownToDocJson(markdown)).docJson;
  if (!imported) throw new Error('表格导入失败');
  return imported;
}

function tableRootId(document: JSONContent): string {
  const id: unknown = document.content?.[0]?.attrs?.id;
  if (typeof id !== 'string') throw new Error('基线缺少表格根块');
  return id;
}

async function openWithTableUpdate(editor: Editor, baseline: JSONContent, newMarkdown: string) {
  const data: MarkdownRevisionSnapshot = {
    content: baseline, versionNumber: 1,
    pendingRevisions: [{ id: 'pending-table', revision: 1, blockId: tableRootId(baseline), newMarkdown,
      source: 'ai', operation: 'update', metaJson: JSON.stringify({ operation: 'update' }), createdAt: 1, updatedAt: 1 }],
  };
  mocks.read.mockResolvedValueOnce({ success: true, data });
  const session = beginMarkdownDocumentSession(editor, 'table-document', { setDirty: vi.fn(), reportError: vi.fn() });
  await loadMarkdownDocumentSession(editor, session);
  return useRevisionStore(editor);
}

/** 文档里带某种修订标记的文字总长，即读者看到的删除线／新增下划线的字数。 */
function markedTextLength(editor: Editor, changeType: 'insert' | 'delete'): number {
  let length = 0;
  editor.state.doc.descendants(node => {
    if (node.isText && node.marks.some(mark => mark.type.name === 'revisionMark' && mark.attrs.changeType === changeType)) {
      length += node.text?.length ?? 0;
    }
  });
  return length;
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => { editors.splice(0).forEach(editor => editor.destroy()); vi.restoreAllMocks(); });



function tableRoots(editor: Editor): ProseMirrorNode[] {
  const roots: ProseMirrorNode[] = [];
  editor.state.doc.forEach(node => { if (node.firstChild?.type.name === 'table') roots.push(node); });
  return roots;
}

function cellTexts(table: ProseMirrorNode): string[][] {
  const rows: string[][] = [];
  table.forEach(row => { const cells: string[] = []; row.forEach(cell => cells.push(cell.textContent)); rows.push(cells); });
  return rows;
}

/** 某段文字在文档中的结束位置（落在格内文字末尾）。 */
function positionAfterText(editor: Editor, text: string): number {
  let found = -1;
  editor.state.doc.descendants((node, position) => {
    if (found < 0 && node.isText && node.text?.includes(text)) found = position + node.text.indexOf(text) + text.length;
  });
  if (found < 0) throw new Error(`文档里没有“${text}”`);
  return found;
}

/** 第 row 行第 column 列内容块里的位置（空格也能定位）。 */
function positionInCell(editor: Editor, row: number, column: number): number {
  const root = tableRoots(editor)[0];
  let rootPos = -1;
  editor.state.doc.forEach((node, position) => { if (node === root) rootPos = position; });
  const table = root.child(0);
  let position = rootPos + 2; // rootBlock 开始 + table 开始
  for (let index = 0; index < row; index++) position += table.child(index).nodeSize;
  position += 1; // tableRow 开始
  for (let index = 0; index < column; index++) position += table.child(row).child(index).nodeSize;
  return position + 2; // cell 开始 + 内容块开始
}

async function serializeProposal(markdown: string): Promise<string> {
  const editor = createEditor();
  const proposed = editor.schema.nodeFromJSON(await importDocument(markdown)).firstChild;
  if (!proposed) throw new Error('提议表格导入失败');
  return markdownSerializer.serialize(proposed).trim();
}

/** 按账本剥离显示投影，得到“接受后”的表格 Markdown。 */
function serializePreview(editor: Editor, blockId: string): string {
  const root = tableRoots(editor)[0];
  const preview = stripRevisionRoot(root, 'preview', getRevisionState(editor).projections.get(blockId)?.tableStructure);
  if (!preview) throw new Error('预览为空');
  return markdownSerializer.serialize(preview).trim();
}

const withColumn = (markdown: string, header: string, value: (row: number) => string) => markdown.split('\n')
  .map((line, index) => `${line} ${index === 0 ? header : index === 1 ? '---' : value(index)} |`).join('\n');
const withoutColumn = (markdown: string, column: number) => markdown.split('\n')
  .map(line => { const cells = line.split('|'); cells.splice(column + 1, 1); return cells.join('|'); }).join('\n');

it('只改格：只留一张表，改动的格内显示旧字删除线加新字，块头按“处”计数', async () => {
  const editor = createEditor();
  const baseline = await importDocument(BASELINE_TABLE);
  const store = await openWithTableUpdate(editor, baseline, PROPOSED_TABLE);
  const blockId = tableRootId(baseline);

  expect(store.getCanonicalSession(blockId)?.projection).toBe('ready');
  const roots = tableRoots(editor);
  expect(roots).toHaveLength(1);
  // 表格节点沿用原表：表格 id 不变，未改的格没有任何修订标记。
  expect(roots[0].child(0).attrs.id).toBe(baseline.content?.[0]?.content?.[0]?.attrs?.id);
  expect(cellTexts(roots[0].child(0))[2][2]).toBe('没有统一入口侧栏已显示运行状态');
  expect(markedTextLength(editor, 'delete')).toBeGreaterThan(0);
  expect(markedTextLength(editor, 'insert')).toBeGreaterThan(0);

  const summary = readRevisionIndicatorSummary(store.getCanonicalSession(blockId));
  expect({ insertCount: summary.insertCount, deleteCount: summary.deleteCount }).toEqual({ insertCount: 2, deleteCount: 2 });
  expect(store.canonicalPendingStats.value).toEqual({ insertCount: 2, deleteCount: 2 });
  // 未编辑时还原出的基线与数据库正文完全一致；预览与提议一致。
  expect(store.readBaseline().eq(editor.schema.nodeFromJSON(baseline))).toBe(true);
  expect(serializePreview(editor, blockId)).toBe(await serializeProposal(PROPOSED_TABLE));
});

it('修订期间未改的格、改了字的格都照常打字，保存还原出“原表加这次打字”，不报冲突', async () => {
  const editor = createEditor();
  const baseline = await importDocument(BASELINE_TABLE);
  const store = await openWithTableUpdate(editor, baseline, PROPOSED_TABLE);

  editor.view.dispatch(editor.state.tr.insertText('（本地）', positionAfterText(editor, 'SQLite 与文件存储')));
  // 改了字的格：紧跟在 AI 新增的字后面打字，修订标记不延伸，打的字算本地编辑。
  editor.view.dispatch(editor.state.tr.insertText('（待定）', positionAfterText(editor, '已有定时任务')));
  const saved = store.readBaseline().firstChild?.child(0);
  if (!saved) throw new Error('基线缺少表格');
  expect(cellTexts(saved)).toEqual([
    ['模块', '现状', '缺口'],
    ['文档数据库', 'SQLite 与文件存储（本地）', '保持'],
    ['审阅', '待定修订与批注', '没有统一入口'],
    ['自动化', '没有调度器（待定）', '由外部触发'],
  ]);
});

it('审阅期间在表格里打字后整表接受：提交的就是屏幕所见（AI 改动加用户输入），并声明该块已由编辑器合并', async () => {
  const editor = createEditor();
  const baseline = await importDocument(BASELINE_TABLE);
  const store = await openWithTableUpdate(editor, baseline, PROPOSED_TABLE);
  const blockId = tableRootId(baseline);
  editor.view.dispatch(editor.state.tr.insertText('（本地）', positionAfterText(editor, 'SQLite 与文件存储')));
  mocks.commit.mockResolvedValueOnce({ success: true, data: { content: baseline, pendingRevisions: [], versionNumber: 2 } });

  await store.acceptAllRevisions(blockId);

  const request = MarkdownRevisionCommitSchema.parse(mocks.commit.mock.calls[0]?.[0]);
  expect(request.decision).toEqual({ mode: 'accept', blockId, mergedBlockIds: [blockId] });
  const submitted = editor.schema.nodeFromJSON(request.baseline).firstChild?.child(0);
  if (!submitted) throw new Error('提交缺少表格');
  expect(cellTexts(submitted)).toEqual([
    ['模块', '现状', '缺口'],
    ['文档数据库', 'SQLite 与文件存储（本地）', '保持'],
    ['审阅', '待定修订与批注', '侧栏已显示运行状态'],
    ['自动化', '已有定时任务', '由外部触发'],
  ]);
});

it('没改过的块整表接受仍交给后端按提议替换', async () => {
  const editor = createEditor();
  const baseline = await importDocument(BASELINE_TABLE);
  const store = await openWithTableUpdate(editor, baseline, PROPOSED_TABLE);
  mocks.commit.mockResolvedValueOnce({ success: true, data: { content: baseline, pendingRevisions: [], versionNumber: 2 } });

  await store.acceptAllRevisionsInDocument();

  const request = MarkdownRevisionCommitSchema.parse(mocks.commit.mock.calls[0]?.[0]);
  expect(request.decision).toEqual({ mode: 'accept' });
  expect(editor.schema.nodeFromJSON(request.baseline).eq(editor.schema.nodeFromJSON(baseline))).toBe(true);
});

it('后端已接纳的非标准块 id（手写 root-table-a、旧版占位 <uuid>-inner）首次打字不改名，待定修订仍认得这张表', async () => {
  const editor = createEditor();
  const imported = await importDocument(BASELINE_TABLE);
  const [root] = imported.content ?? [];
  const [table] = root?.content ?? [];
  if (!root || !table) throw new Error('基线缺少表格');
  const legacyInnerId = '3f2a1b7c-9d4e-4f6a-8b1c-2d3e4f5a6b7c-inner';
  const baseline: JSONContent = {
    ...imported,
    content: [
      { ...root, attrs: { ...root.attrs, id: 'root-table-a' } },
      { type: 'rootBlock', attrs: { id: 'root-note-0a1b2c3d' }, content: [{ type: 'baseBlock', attrs: { id: legacyInnerId, blockType: 'base' }, content: [{ type: 'text', text: '旧版占位' }] }] },
    ],
  };
  const store = await openWithTableUpdate(editor, baseline, PROPOSED_TABLE);

  editor.view.dispatch(editor.state.tr.insertText('（本地）', positionAfterText(editor, 'SQLite 与文件存储')));

  // 改名会让按旧 id 记的账本失联：readBaseline 找不到投影，正文带着修订标记去保存而被后端拒绝。
  expect(editor.state.doc.child(0).attrs.id).toBe('root-table-a');
  expect(editor.state.doc.child(1).child(0).attrs.id).toBe(legacyInnerId);
  expect(store.getCanonicalSession('root-table-a')?.projection).toBe('ready');
  const saved = store.readBaseline();
  let marked = false;
  saved.descendants(node => { if (node.marks.some(mark => mark.type.name === 'revisionMark')) marked = true; });
  expect(marked).toBe(false);
  const savedTable = saved.firstChild?.child(0);
  if (!savedTable) throw new Error('基线缺少表格');
  expect(cellTexts(savedTable)[1][1]).toBe('SQLite 与文件存储（本地）');
});

it('缺失或重复的块 id 仍在编辑时补发新 id', () => {
  const editor = createEditor();
  editor.commands.setContent({ type: 'doc', content: [
    { type: 'rootBlock', attrs: { id: 'root-same' }, content: [{ type: 'baseBlock', attrs: { id: 'block-a', blockType: 'base' }, content: [{ type: 'text', text: '一' }] }] },
    { type: 'rootBlock', attrs: { id: 'root-same' }, content: [{ type: 'baseBlock', attrs: { id: ' ', blockType: 'base' }, content: [{ type: 'text', text: '二' }] }] },
  ] });
  editor.view.dispatch(editor.state.tr.insertText('！', positionAfterText(editor, '二')));

  const ids = [editor.state.doc.child(0).attrs.id, editor.state.doc.child(1).attrs.id];
  expect(ids[0]).toBe('root-same');
  expect(ids[1]).not.toBe('root-same');
  expect(editor.state.doc.child(1).child(0).attrs.id).toMatch(/^root-[0-9a-f]{8}$/);
});

/** lines：[新增行, 删除行, 新增列, 删除列] 的个数。 */
const STRUCTURE_CASES: Array<{ name: string; proposed: string; counts: { insertCount: number; deleteCount: number }; lines: [number, number, number, number] }> = [
  { name: '中间加一行', proposed: BASELINE_TABLE.replace('| 自动化', '| 插件 | 官方目录 | 签名校验 |\n| 自动化'), counts: { insertCount: 1, deleteCount: 0 }, lines: [1, 0, 0, 0] },
  { name: '末尾加一个空行', proposed: `${BASELINE_TABLE}\n|  |  |  |`, counts: { insertCount: 1, deleteCount: 0 }, lines: [1, 0, 0, 0] },
  { name: '删一行', proposed: BASELINE_TABLE.replace('| 审阅 | 待定修订与批注 | 没有统一入口 |\n', ''), counts: { insertCount: 0, deleteCount: 1 }, lines: [0, 1, 0, 0] },
  { name: '末尾加一列', proposed: withColumn(BASELINE_TABLE, '负责人', row => `甲${row}`), counts: { insertCount: 1, deleteCount: 0 }, lines: [0, 0, 1, 0] },
  { name: '删中间一列', proposed: withoutColumn(BASELINE_TABLE, 1), counts: { insertCount: 0, deleteCount: 1 }, lines: [0, 0, 0, 1] },
  {
    // 被删的行紧挨着改了一格的行：后者仍要认作“同一行改了字”，不能显示成删一行加一行。
    name: '删前一行、改后一行的一格',
    proposed: BASELINE_TABLE.replace('| 审阅 | 待定修订与批注 | 没有统一入口 |\n', '').replace('没有调度器', '已有定时任务'),
    counts: { insertCount: 1, deleteCount: 2 },
    lines: [0, 1, 0, 0],
  },
  {
    name: '删一行、改一格、加一行',
    proposed: BASELINE_TABLE.replace('| 文档数据库 | SQLite 与文件存储 | 保持 |\n', '').replace('没有调度器', '已有定时任务').concat('\n| 搜索 | 向量检索 | 无 |'),
    counts: { insertCount: 2, deleteCount: 2 },
    lines: [1, 1, 0, 0],
  },
  {
    // 删除的行与新增的列交叉处补空格占位；两个占位格的内容块 id 不能重名（见下方 id 断言）。
    name: '删一行、加两列',
    proposed: withColumn(withColumn(BASELINE_TABLE.replace('| 审阅 | 待定修订与批注 | 没有统一入口 |\n', ''), '负责人', row => `甲${row}`), '备注', row => `注${row}`),
    counts: { insertCount: 2, deleteCount: 1 },
    lines: [0, 1, 2, 0],
  },
];

/** 文档里重名的块 id：重名会让 UniqueIds 去改只读格，被结构锁整条拦下。 */
function duplicateIds(editor: Editor): string[] {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  editor.state.doc.descendants(node => {
    const id: unknown = node.attrs.id;
    if (typeof id !== 'string') return;
    if (seen.has(id)) duplicates.push(id);
    seen.add(id);
  });
  return duplicates;
}

it.each(STRUCTURE_CASES)('增删行列（$name）：一张表内显示，未编辑可还原原表，预览等于提议', async ({ proposed, counts, lines }) => {
  const editor = createEditor();
  const baseline = await importDocument(BASELINE_TABLE);
  const store = await openWithTableUpdate(editor, baseline, proposed);
  const blockId = tableRootId(baseline);

  expect(store.getCanonicalSession(blockId)?.projection).toBe('ready');
  expect(tableRoots(editor)).toHaveLength(1);
  const structure = getRevisionState(editor).projections.get(blockId)?.tableStructure;
  expect(structure && [structure.insertedRows.length, structure.deletedRows.length,
    structure.insertedColumns.length, structure.deletedColumns.length]).toEqual(lines);
  expect(store.canonicalPendingStats.value).toEqual(counts);
  expect(duplicateIds(editor)).toEqual([]);
  expect(store.readBaseline().eq(editor.schema.nodeFromJSON(baseline))).toBe(true);
  expect(serializePreview(editor, blockId)).toBe(await serializeProposal(proposed));
});

it('结构锁：修订期间不能增删行列，新增、删除的行列只读；未改的格照常可改', async () => {
  const editor = createEditor();
  const baseline = await importDocument(BASELINE_TABLE);
  // 删“审阅”一行、末尾加一行：第 2 行是删除行，第 4 行是新增行（投影表的下标，含表头）。
  const proposed = BASELINE_TABLE.replace('| 审阅 | 待定修订与批注 | 没有统一入口 |\n', '').concat('\n| 搜索 | 向量检索 | 无 |');
  const store = await openWithTableUpdate(editor, baseline, proposed);
  const before = editor.state.doc;
  expect(cellTexts(tableRoots(editor)[0].child(0)).map(row => row[0])).toEqual(['模块', '文档数据库', '审阅', '自动化', '搜索']);

  // 光标在最后一格，加一行（Tab 在最后一格、行列柄、粘贴撑大表格最终都是这类事务）。
  editor.commands.setTextSelection(positionInCell(editor, 4, 2));
  editor.commands.addRowAfter();
  editor.commands.setTextSelection(positionInCell(editor, 1, 0));
  editor.commands.addColumnAfter();
  editor.commands.deleteRow();
  expect(editor.state.doc.eq(before)).toBe(true);

  // 新增行、删除行里的格不能打字：新增行在还原原表时整行去掉，打的字会悄悄丢失。
  editor.view.dispatch(editor.state.tr.insertText('X', positionInCell(editor, 4, 0)));
  editor.view.dispatch(editor.state.tr.insertText('X', positionInCell(editor, 2, 1)));
  expect(editor.state.doc.eq(before)).toBe(true);

  // 未改的格可以改，保存还原出原表的行列。
  editor.view.dispatch(editor.state.tr.insertText('！', positionAfterText(editor, '由外部触发')));
  expect(editor.state.doc.eq(before)).toBe(false);
  const saved = store.readBaseline().firstChild?.child(0);
  if (!saved) throw new Error('基线缺少表格');
  expect(cellTexts(saved).map(row => row[2])).toEqual(['缺口', '保持', '没有统一入口', '由外部触发！']);
});

it('对不准的改动（列顺序互换）退回旧表加新表，删除数按画了删除线的字数计', async () => {
  const editor = createEditor();
  const baseline = await importDocument(BASELINE_TABLE);
  const swapped = BASELINE_TABLE.split('\n').map(line => { const cells = line.split('|'); [cells[2], cells[3]] = [cells[3], cells[2]]; return cells.join('|'); }).join('\n');
  const store = await openWithTableUpdate(editor, baseline, swapped);
  const blockId = tableRootId(baseline);

  expect(store.getCanonicalSession(blockId)?.projection).toBe('ready');
  expect(tableRoots(editor)).toHaveLength(2);
  expect(getRevisionState(editor).projections.get(blockId)?.tableStructure).toBeUndefined();
  const summary = readRevisionIndicatorSummary(store.getCanonicalSession(blockId));
  expect({ insertCount: summary.insertCount, deleteCount: summary.deleteCount })
    .toEqual({ insertCount: markedTextLength(editor, 'insert'), deleteCount: markedTextLength(editor, 'delete') });
});

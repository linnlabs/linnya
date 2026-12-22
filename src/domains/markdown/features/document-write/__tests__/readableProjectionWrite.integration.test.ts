import Database from 'better-sqlite3';
import type { MarkdownRevisionCommit } from '@app/schemas';
import { marked, type Token, type Tokens } from 'marked';
import { Transform } from 'prosemirror-transform';
import { parseMarkdownDocJson, workspaceMarkdownSchemaLite, type MarkdownDocJson } from '../../normalization/runtime';
import { afterEach, describe, expect, it } from 'vitest';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { ASSET_LEDGER_SCHEMAS } from 'src/domains/assets/features/asset-ledger/infrastructure/sqlite/schemas/assetLedger.schema';
import { MARKDOWN_DOCUMENT_SCHEMAS } from '../../document-storage/infrastructure/sqlite/schemas/document.schema';
import { DOCUMENT_COMMENT_SCHEMAS } from 'src/domains/comments/infrastructure/sqlite/commentSchema';
import { PENDING_REVISION_SCHEMAS } from '../../document-storage/infrastructure/sqlite/schemas/blocks/pending-revision.schema';
import { BLOCK_HISTORY_SCHEMAS } from '../../document-storage/infrastructure/sqlite/schemas/blocks/block-history.schema';
import { IMAGE_BLOCK_SCHEMAS } from '../../document-storage/infrastructure/sqlite/schemas/blocks/image.schema';
import { MarkdownDocumentService } from '../../document-storage';
import { PendingRevisionApplyService } from '../../pending-revisions';
import { readMarkdownDocumentView, readMarkdownVfsContent } from '../../document-read';
import { createMarkdownReadDatabase } from '../../../infrastructure/sqlite/markdownReadDatabaseAdapter';
import { buildMarkdownDocumentFromText, markdownTextDocumentBuilder } from '../orchestration/buildMarkdownDocumentFromText';
import { writeMarkdownDocumentFromText } from '../orchestration/writeMarkdownDocumentFromText';

const databases: Database.Database[] = [];
afterEach(() => databases.splice(0).forEach(db => db.close()));

function setup() {
  const db = new Database(':memory:');
  databases.push(db);
  db.pragma('foreign_keys = ON');
  for (const sql of [
    ...CORE_SCHEMAS, ...ASSET_LEDGER_SCHEMAS, ...MARKDOWN_DOCUMENT_SCHEMAS, ...DOCUMENT_COMMENT_SCHEMAS,
    ...IMAGE_BLOCK_SCHEMAS, ...PENDING_REVISION_SCHEMAS, ...BLOCK_HISTORY_SCHEMAS,
  ]) db.exec(sql);
  db.prepare("INSERT INTO workspace_nodes (id, project_id, parent_id, type, name, created_at, updated_at) VALUES ('doc', NULL, NULL, 'document', 'test', 1, 1)").run();
  const store = new MarkdownDocumentService(db);
  const normalizer = markdownTextDocumentBuilder;
  const read = () => readMarkdownVfsContent({ db: createMarkdownReadDatabase(db), documentId: 'doc' });
  const write = (targetText: string) => writeMarkdownDocumentFromText({
    documentStore: store, documentId: 'doc', targetText, toolName: 'write_file',
    annotationAdmission: { author: 'AI', meta: { source: 'agent' } },
    touchDocumentUpdatedAt: () => undefined,
  });
  const view = () => readMarkdownDocumentView({
    readDb: createMarkdownReadDatabase(db), store,
    request: { documentId: 'doc', documentName: 'test', viewMode: 'preview', maxChars: 4000, offsetChars: 0, structureOnly: false },
  });
  const commit = (decision: MarkdownRevisionCommit['decision']) => {
    const version = store.getLatestVersion('doc');
    if (!version) throw new Error('Missing test document');
    return new PendingRevisionApplyService(store).commitEditorRevision({
      documentId: 'doc', expectedVersionNumber: version.version_number,
      expectedPending: store.getPendingRevisions('doc').map(({ id, revision }) => ({ id, revision })),
      baseline: store.getDocument('doc'), decision,
    });
  };
  return { store, normalizer, read, write, view, commit, accept: () => commit({ mode: 'accept' }) };
}

function markedLevels(tokens: Token[], depth = 0): number[] {
  return tokens.filter((token): token is Tokens.List => token.type === 'list')
    .flatMap(list => list.items.flatMap(item => [depth, ...markedLevels(item.tokens, depth + 1)]));
}

describe('readable Markdown projection create → pending → accept → current', () => {
  it('编号跨位、任务与多级混排经过待审、DocumentView 和接受后与 marked 层级一致', async () => {
    const { store, normalizer, read, write, view, accept } = setup();
    const created = await buildMarkdownDocumentFromText({ markdown: '开头', normalizer, resolveCitationSources: async () => [] });
    store.createDocument('doc', created.content);
    const markdown = '开头\n\n9. 甲\n   - [x] 任务\n     + 后续\n10. 乙\n    1) 内层\n       - 孙项\n\n    2) 同级\n\n分隔\n\n10) 重开\n    * 子项';
    const expected = [0, 1, 2, 0, 1, 2, 1, 0, 1];
    await write(markdown);
    const preview = read()?.text ?? '';
    expect(markedLevels(marked.lexer(preview))).toEqual(expected);
    expect(preview).toBe(markdown);
    const presentation = (await view()).data.presentation;
    if (presentation?.kind !== 'blocks') throw new Error('Missing DocumentView block ranges');
    expect(presentation.items.map(item => item.text)).toEqual(markdown.split(/\n+/));
    const child = store.getPendingRevisions('doc').find(row => row.new_markdown === '    1) 内层');
    expect(JSON.parse(child?.meta_json ?? '{}')).toMatchObject({ listLevel: 1, listSeparatorBefore: 'tight' });
    expect((await write(preview)).edits).toEqual([]);
    await accept();
    const levels = store.getDocument('doc').content.map(root => root.content?.[0])
      .filter(node => node?.type === 'listItemBlock').map(node => node?.attrs?.level);
    expect(levels).toEqual(expected);
    expect(read()?.text).toBe(markdown);
    expect((await write(markdown)).edits).toEqual([]);
  });

  it('旧两格提议随可见父项重新缩进，改父项编号不重写子项，接受后保持原层级', async () => {
    const { store, normalizer, read, write, view, accept } = setup();
    const markdown = '9. 甲\n   - 原稿\n   - 同文\n   - 保留';
    const created = await buildMarkdownDocumentFromText({ markdown, normalizer, resolveCitationSources: async () => [] });
    store.createDocument('doc', created.content);
    const roots = store.getDocument('doc').content;
    const id = roots[1].attrs?.id;
    const same = roots[2].attrs?.id;
    if (typeof id !== 'string' || typeof same !== 'string') throw new Error('Missing child identity');
    store.setPendingRevision('doc', id, '  - 旧提议', 'ai', { operation: 'update', listSeparatorBefore: 'tight' });
    store.setPendingRevision('doc', same, '  - 同文', 'ai', { operation: 'update' });
    const old = store.getPendingRevisions('doc');
    const preview = markdown.replace('原稿', '旧提议');
    expect(read()?.text).toBe(preview);
    expect(await write(preview)).toMatchObject({ edits: [], cancelledCount: 0 });
    const wider = '10. 甲\n    - 旧提议\n    - 同文\n    - 保留';
    expect((await write(wider)).edits).toMatchObject([{ operation: 'update', blockId: roots[0].attrs?.id }]);
    expect(read()?.text).toBe(wider);
    expect((await view()).data.details).toMatchObject({
      pendingDiffs: expect.arrayContaining([expect.objectContaining({ newText: '    - 旧提议' })]),
    });
    expect((await write(wider)).edits).toEqual([]);
    expect(store.getPendingRevisions('doc')).toEqual(expect.arrayContaining(old));
    await accept();
    expect(store.getDocument('doc').content.map(root => root.content?.[0].attrs?.level)).toEqual([0, 1, 1, 1]);
    expect(read()?.text).toBe(wider);
    expect((await write(wider)).edits).toEqual([]);
  });

  it('同样四格的子项从两层无序改为一层编号，能够识别层级变化并撤销', async () => {
    const { store, normalizer, read, write, accept } = setup();
    const original = '- 外\n  - 内\n    - 子项';
    const created = await buildMarkdownDocumentFromText({ markdown: original, normalizer, resolveCitationSources: async () => [] });
    store.createDocument('doc', created.content);
    const next = '- 外\n10. 内\n    - 子项';
    const childId = store.getDocument('doc').content[2].attrs?.id;
    expect((await write(next)).edits).toContainEqual(expect.objectContaining({ operation: 'update', blockId: childId }));
    const child = store.getPendingRevisions('doc').find(row => row.target_block_id === childId);
    expect(child?.new_markdown).toBe('    - 子项');
    expect(JSON.parse(child?.meta_json ?? '{}')).toMatchObject({ listLevel: 1 });
    expect(read()?.text).toBe(next);
    expect((await write(next)).edits).toEqual([]);
    await write(original);
    expect(store.getPendingRevisions('doc')).toEqual([]);
    await write(next);
    await accept();
    expect(store.getDocument('doc').content.map(root => root.content?.[0].attrs?.level)).toEqual([0, 0, 1]);
    expect(read()?.text).toBe(next);
  });

  it('部分审阅写回剩余子项时沿用待确认父项的内容列与全文层级', async () => {
    const { store, normalizer, read, write, commit, accept } = setup();
    const created = await buildMarkdownDocumentFromText({
      markdown: '9. 父项\n   - 原文', normalizer, resolveCitationSources: async () => [],
    });
    store.createDocument('doc', created.content);
    await write('10. 父项\n    - 第一处和第二处');
    const id = store.getDocument('doc').content[1].attrs?.id;
    if (typeof id !== 'string') throw new Error('Missing child identity');
    // 行内决策提交的是独立的 rootBlock，编辑器没有投影整篇的父项。
    await commit({ mode: 'resolve', blockId: id, remainingMarkdown: '  - 第二处' });
    expect(store.getPendingRevisions('doc').find(row => row.target_block_id === id)?.new_markdown).toBe('    - 第二处');
    expect(read()?.text).toBe('10. 父项\n    - 第二处');
    await accept();
    expect(store.getDocument('doc').content[1].content?.[0].attrs?.level).toBe(1);
  });

  it('删除父项后按前一可见项重新对齐子项、批注和孙项，只产生删除修订', async () => {
    const { store, normalizer, read, write, accept } = setup();
    const created = await buildMarkdownDocumentFromText({
      markdown: '9. 甲\n10. 乙\n    - 子项\n\n      <!-- 备注 -->\n      - 孙项',
      normalizer, resolveCitationSources: async () => [],
    });
    store.createDocument('doc', created.content);
    const original = read()?.text ?? '';
    expect(original).toContain('\n      <!-- linnya-annotation:v1');
    const next = original.replace('10. 乙\n', '').replace(/^ /gm, '');
    expect((await write(next)).edits).toMatchObject([{ operation: 'delete' }]);
    expect(read()?.text).toBe(next);
    expect(markedLevels(marked.lexer(next))).toEqual([0, 1, 2]);
    expect((await write(next)).edits).toEqual([]);
    await accept();
    expect(read()?.text).toBe(next);
  });

  it('keeps lists, table alignment and literal prose stable without creating normalization-only edits', async () => {
    const { store, normalizer, read, write } = setup();
    const markdown = 'Clause 202(c) has foo_bar and 10 > 2.\n\n3) first\n4) second\n\nPause.\n\n7. third\n\n| Name | Value |\n| :--- | ---: |\n| Alpha | 12 |';
    const created = await buildMarkdownDocumentFromText({
      markdown, normalizer, resolveCitationSources: async () => [],
    });
    store.createDocument('doc', created.content);
    const current = read()?.text ?? '';
    expect(current).toContain('202(c)');
    expect(current).toContain('3) first');
    expect(current).toContain('4) second');
    expect(current).toContain('7. third');
    expect(current).toContain('| :--- | ---: |');
    expect((await write(current)).edits).toEqual([]);
    const edited = current.replace('second', 'revised');
    expect((await write(edited)).edits).toHaveLength(1);
    expect(read()?.text).toBe(edited);
    const version = store.getLatestVersion('doc');
    if (!version) throw new Error('Missing test document');
    await new PendingRevisionApplyService(store).commitEditorRevision({
      documentId: 'doc', expectedVersionNumber: version.version_number,
      expectedPending: store.getPendingRevisions('doc').map(({ id, revision }) => ({ id, revision })),
      baseline: store.getDocument('doc'), decision: { mode: 'accept' },
    });
    expect(read()?.text).toBe(edited);
    expect((await write(edited)).edits).toEqual([]);
  });
  it('preserves tight/loose boundaries by target position through spacing-only edits, cancellation and acceptance', async () => {
    const { store, normalizer, read, write } = setup();
    const markdown = '- repeat\n- repeat\n\n- repeat\n  + nested\n\nParagraph.\n\n0) restart\n1) next';
    const created = await buildMarkdownDocumentFromText({ markdown, normalizer, resolveCitationSources: async () => [] });
    store.createDocument('doc', created.content);
    expect(read()?.text).toBe(markdown);
    expect((await write(markdown)).edits).toEqual([]);

    // 相同文字的三项不能通过 Markdown 字符串 key 共享间隔；只改变第二项的间隔。
    const loose = markdown.replace('- repeat\n- repeat', '- repeat\n\n- repeat');
    expect((await write(loose)).edits).toHaveLength(1);
    expect(read()?.text).toBe(loose);
    expect((await write(loose)).edits).toEqual([]);
    await write(markdown);
    expect(store.getPendingRevisions('doc')).toHaveLength(0);
    expect(read()?.text).toBe(markdown);

    await write(loose);
    const version = store.getLatestVersion('doc');
    if (!version) throw new Error('Missing test document');
    await new PendingRevisionApplyService(store).commitEditorRevision({
      documentId: 'doc', expectedVersionNumber: version.version_number,
      expectedPending: store.getPendingRevisions('doc').map(({ id, revision }) => ({ id, revision })),
      baseline: store.getDocument('doc'), decision: { mode: 'accept' },
    });
    expect(read()?.text).toBe(loose);
    expect((await write(loose)).edits).toEqual([]);
  });

  it('preserves literal brackets, Unicode formulae and presentation through real pending acceptance', async () => {
    const { store, normalizer, read, write } = setup();
    const created = await buildMarkdownDocumentFromText({
      markdown: '&#91;1\\] 张三的研究。\n\n$$\n\\text{中文研究} + α\n$$\n\n需要修改。',
      normalizer, resolveCitationSources: async () => [],
    });
    store.createDocument('doc', created.content);
    const initial = store.getDocument('doc');
    initial.content[2].attrs = { ...initial.content[2].attrs, textColor: 'red', backgroundColor: 'yellow' };
    const paragraph = initial.content[2].content?.[0];
    if (!paragraph) throw new Error('Missing paragraph');
    paragraph.attrs = { ...paragraph.attrs, textAlign: 'center' };
    store.updateDocument('doc', initial);
    const current = read()?.text ?? '';
    expect(current).toContain('中文研究');
    expect((await write(current)).edits).toEqual([]);
    await write(current.replace('需要修改', '已经修改'));
    await new PendingRevisionApplyService(store).commitEditorRevision({
      documentId: 'doc', expectedVersionNumber: store.getLatestVersion('doc')!.version_number,
      expectedPending: store.getPendingRevisions('doc').map(({ id, revision }) => ({ id, revision })),
      baseline: store.getDocument('doc'), decision: { mode: 'accept' },
    });
    const final = store.getDocument('doc');
    expect(final.content[0].content?.[0].type).toBe('baseBlock');
    expect(final.content[1].content?.[0]).toMatchObject({ type: 'latexBlock', attrs: { latexSource: '\\text{中文研究} + α' } });
    expect(final.content[2]).toMatchObject({ attrs: { textColor: 'red', backgroundColor: 'yellow' }, content: [{ attrs: { textAlign: 'center' } }] });
  });

  it('round-trips existing images, snapshots copies and rejects missing or mixed sources atomically', async () => {
    const { store, read, write } = setup();
    store.createDocument('doc', { type: 'doc', content: [
      { type: 'rootBlock', attrs: { id: 'image-root' }, content: [{ type: 'imageBlock', attrs: {
        id: 'image-one', src: 'media://existing.png', alt: '原始文件.png', width: 600, height: 400, alignment: 'right',
      } }] },
      { type: 'rootBlock', attrs: { id: 'text-root' }, content: [{ type: 'baseBlock', attrs: { id: 'text-one' }, content: [{ type: 'text', text: '分隔段落' }] }] },
    ] });
    const current = read()?.text ?? '';
    expect(current).toContain('![](<linnya-image://image-one>)');
    expect((await write(current)).edits).toEqual([]);
    await write(current.replace('![]', '![中文题注]'));
    expect(store.getPendingRevisions('doc')).toHaveLength(1);
    const accept = () => new PendingRevisionApplyService(store).commitEditorRevision({
      documentId: 'doc', expectedVersionNumber: store.getLatestVersion('doc')!.version_number,
      expectedPending: store.getPendingRevisions('doc').map(({ id, revision }) => ({ id, revision })),
      baseline: store.getDocument('doc'), decision: { mode: 'accept' },
    });
    await accept();
    expect(store.getDocument('doc').content[0].content?.[0]).toMatchObject({ type: 'imageBlock', attrs: {
      id: 'image-one', caption: '中文题注', src: 'media://existing.png', alt: '原始文件.png', width: 600, height: 400, alignment: 'right',
    } });
    await write(`${read()?.text}\n\n![副本](linnya-image://image-one)`);
    const pending = store.getPendingRevisions('doc')[0];
    const snapshot = JSON.parse(pending.meta_json ?? '{}');
    expect(snapshot.image.id).not.toBe('image-one');
    expect(snapshot.image.src).toBe('media://existing.png');
    await accept();
    expect(store.getDocument('doc').content[2].content?.[0].attrs?.caption).toBe('副本');
    const unchanged = store.getLatestVersion('doc');
    await expect(write('正文修改\n\n![坏引用](linnya-image://missing)')).rejects.toThrow('MARKDOWN_IMAGE_INVALID');
    await expect(write('正文 ![混排](linnya-image://image-one)')).rejects.toThrow('MARKDOWN_IMAGE_INVALID');
    await expect(write('![远程](https://example.com/image.png)')).rejects.toThrow('MARKDOWN_IMAGE_INVALID');
    expect(store.getLatestVersion('doc')).toEqual(unchanged);
    expect(store.getPendingRevisions('doc')).toEqual([]);
  });

});

function colorText(document: MarkdownDocJson, words: readonly string[]): MarkdownDocJson {
  const tr = new Transform(workspaceMarkdownSchemaLite.nodeFromJSON(document));
  tr.doc.descendants((node, position) => {
    if (!node.isText || !node.text) return;
    for (const word of words) {
      const index = node.text.indexOf(word);
      if (index < 0) continue;
      for (const [type, color] of [['textColor', 'red_text'], ['textHighlight', 'bright_yellow']]) {
        tr.addMark(position + index, position + index + word.length, tr.doc.type.schema.marks[type].create({ color }));
      }
    }
  });
  return parseMarkdownDocJson(tr.doc.toJSON());
}

function coloredText(document: MarkdownDocJson): string[] {
  const texts: string[] = [];
  workspaceMarkdownSchemaLite.nodeFromJSON(document).descendants(node => {
    if (node.isText && node.marks.some(mark => mark.type.name === 'textColor')) {
      expect(node.marks.find(mark => mark.type.name === 'textColor')?.attrs.color).toBe('red_text');
      expect(node.marks.find(mark => mark.type.name === 'textHighlight')?.attrs.color).toBe('bright_yellow');
      texts.push(node.text ?? '');
    }
  });
  return texts;
}

it.each([
  { before: '重点和原句。', after: '重点和改写后的句子。', words: ['重点'], styled: ['重点'] },
  { before: '重点和原句。', after: '**重点**和原句。', words: ['重点'], styled: ['重点'] },
  { before: '重点和原句。', after: '`重点`和原句。', words: ['重点'], styled: [] },
  { before: '重点。', after: '新增重点补充。', words: ['重点'], styled: ['重点'] },
  { before: '重点。', after: '重中之重。', words: ['重点'], styled: ['重'] },
  { before: '😀和重点。', after: '😁与重点。', words: ['😀', '重点'], styled: ['重点'] },
  { before: '👩‍💻与重点。', after: '👩‍🔬和重点。', words: ['👩‍💻', '重点'], styled: ['重点'] },
  { before: '旧词。', after: '新增。', words: ['旧词'], styled: [] },
  { before: '| 名称 | 数值 |\n| --- | --- |\n| 重点 | 10 |\n| 次要 | 20 |',
    after: '| 名称 | 数值 |\n| --- | --- |\n| 新增 | 5 |\n| 重点 | 12 |\n| 次要 | 20 |', words: ['重点'], styled: ['重点'] },
])('file write → Pending → 接受 → 读回保留原文呈现：$after', async ({ before, after, words, styled }) => {
  const { store, normalizer, read, write } = setup();
  const created = await buildMarkdownDocumentFromText({ markdown: before, normalizer, resolveCitationSources: async () => [] });
  store.createDocument('doc', colorText(parseMarkdownDocJson(created.content), words));
  const original = store.getDocument('doc');
  expect((await write(read()?.text ?? '')).edits).toEqual([]);
  await write(after);
  // Pending 期间基线没有被偷偷覆盖；多次更新提议始终从当前真实基线恢复样式。
  expect(store.getDocument('doc')).toEqual(original);
  const accept = new PendingRevisionApplyService(store);
  await accept.commitEditorRevision({ documentId: 'doc', expectedVersionNumber: store.getLatestVersion('doc')!.version_number,
    expectedPending: store.getPendingRevisions('doc').map(({ id, revision }) => ({ id, revision })),
    baseline: original, decision: { mode: 'accept' } });
  expect(coloredText(store.getDocument('doc'))).toEqual(styled);
  expect(store.getPendingRevisions('doc')).toEqual([]);
  expect((await write(read()?.text ?? '')).edits).toEqual([]);
});

it('取消、拒绝和继续修改 Pending 不丢失或复活已删除的呈现', async () => {
  const { store, normalizer, read, write } = setup();
  const created = await buildMarkdownDocumentFromText({ markdown: '重点和原句。', normalizer, resolveCitationSources: async () => [] });
  store.createDocument('doc', colorText(parseMarkdownDocJson(created.content), ['重点']));
  const original = store.getDocument('doc');
  const current = read()?.text ?? '';
  await write('重点和改句。');
  await write(current);
  expect(store.getPendingRevisions('doc')).toEqual([]);
  expect(store.getDocument('doc')).toEqual(original);
  await write('重点和又一次改句。');
  const apply = new PendingRevisionApplyService(store);
  const request = () => ({ documentId: 'doc', expectedVersionNumber: store.getLatestVersion('doc')!.version_number,
    expectedPending: store.getPendingRevisions('doc').map(({ id, revision }) => ({ id, revision })), baseline: store.getDocument('doc') });
  await apply.commitEditorRevision({ ...request(), decision: { mode: 'reject' } });
  expect(store.getDocument('doc')).toEqual(original);
  await write('重点和改句。');
  await write('普通的新内容。');
  await apply.commitEditorRevision({ ...request(), decision: { mode: 'accept' } });
  expect(coloredText(store.getDocument('doc'))).toEqual([]);
});

it('未变行内公式按语义保留呈现，换掉公式后不迁移颜色，也不把新节点 ID 当作改写', async () => {
  const { store, normalizer, write } = setup();
  const created = await buildMarkdownDocumentFromText({ markdown: '$x$ 与原句。', normalizer, resolveCitationSources: async () => [] });
  const content = parseMarkdownDocJson(created.content);
  const formula = content.content[0].content?.[0]?.content?.find(node => node.type === 'inlineLatex');
  if (!formula) throw new Error('Missing formula');
  formula.marks = [{ type: 'textColor', attrs: { color: 'red_text' } }];
  store.createDocument('doc', content);
  const apply = new PendingRevisionApplyService(store);
  for (const [markdown, preserved] of [['$x$ 与改句。', true], ['$y$ 与再改句。', false]] as const) {
    await write(markdown);
    const result = await apply.commitEditorRevision({ documentId: 'doc', expectedVersionNumber: store.getLatestVersion('doc')!.version_number,
      expectedPending: store.getPendingRevisions('doc').map(({ id, revision }) => ({ id, revision })),
      baseline: store.getDocument('doc'), decision: { mode: 'accept' } });
    expect(result.content.content[0].content?.[0]?.content?.find(node => node.type === 'inlineLatex')?.marks?.some(mark => mark.type === 'textColor') ?? false)
      .toBe(preserved);
  }
});

it('带粗体和斜体的行内公式经真实写入、接受、存储重读及再次导入后保留格式', async () => {
  const { store, normalizer, read, write } = setup();
  const created = await buildMarkdownDocumentFromText({ markdown: '***原句：$E = mc^2$成立。***', normalizer, resolveCitationSources: async () => [] });
  const baseline = parseMarkdownDocJson(created.content);
  const originalFormula = baseline.content[0].content?.[0]?.content?.find(node => node.type === 'inlineLatex');
  if (!originalFormula) throw new Error('Missing formula');
  // 模拟用户在富文本编辑器里给整段设置格式，不能让导入器的旧缺陷先污染基线。
  originalFormula.marks = [{ type: 'bold' }, { type: 'italic' }];
  store.createDocument('doc', baseline);
  const edited = (read()?.text ?? '').replace('原句', '改句');
  await write(edited);
  const version = store.getLatestVersion('doc');
  if (!version) throw new Error('Missing test document version');
  await new PendingRevisionApplyService(store).commitEditorRevision({
    documentId: 'doc', expectedVersionNumber: version.version_number,
    expectedPending: store.getPendingRevisions('doc').map(({ id, revision }) => ({ id, revision })),
    baseline: store.getDocument('doc'), decision: { mode: 'accept' },
  });
  const formula = store.getDocument('doc').content[0].content?.[0]?.content?.find(node => node.type === 'inlineLatex');
  expect(formula?.marks).toEqual([{ type: 'bold' }, { type: 'italic' }]);
  expect(read()?.text).toBe(edited);
  expect((await write(edited)).edits).toEqual([]);
  const imported = await buildMarkdownDocumentFromText({ markdown: edited, normalizer, resolveCitationSources: async () => [] });
  const importedDocument = parseMarkdownDocJson(imported.content);
  expect(importedDocument.content[0]?.content?.[0]?.content?.find(node => node.type === 'inlineLatex')?.marks)
    .toEqual([{ type: 'bold' }, { type: 'italic' }]);
});

it('Agent 改表（改字、插行）经真实写入与接受后保留用户选的表格样式，样式本身不产生编辑', async () => {
  const { store, normalizer, read, write } = setup();
  const created = await buildMarkdownDocumentFromText({
    markdown: '| 产品线 | 营收 |\n| --- | ---: |\n| 桌面端 | 1,284.6 |\n| 云服务 | 892.3 |',
    normalizer, resolveCitationSources: async () => [],
  });
  store.createDocument('doc', created.content);
  const initial = store.getDocument('doc');
  const table = initial.content[0].content?.[0];
  if (table?.type !== 'table') throw new Error('Missing table');
  table.attrs = { ...table.attrs, tableStyle: 'three-line' };
  store.updateDocument('doc', initial);
  const current = read()?.text ?? '';
  expect(current).not.toContain('three-line');
  expect((await write(current)).edits).toEqual([]);
  await write(current.replace('892.3', '901.0').replace('| 云服务 |', '| 插件市场 | 436.0 |\n| 云服务 |'));
  expect(store.getPendingRevisions('doc')).toHaveLength(1);
  await new PendingRevisionApplyService(store).commitEditorRevision({
    documentId: 'doc', expectedVersionNumber: store.getLatestVersion('doc')!.version_number,
    expectedPending: store.getPendingRevisions('doc').map(({ id, revision }) => ({ id, revision })),
    baseline: store.getDocument('doc'), decision: { mode: 'accept' },
  });
  const final = store.getDocument('doc').content[0].content?.[0];
  expect(final).toMatchObject({ type: 'table', attrs: { tableStyle: 'three-line' } });
  expect(final?.content).toHaveLength(4);
  expect(read()?.text).toContain('901.0');
});

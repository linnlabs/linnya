import Database from 'better-sqlite3';
import { createMarkdownAnnotation, type MarkdownRevisionSubmission } from '@app/schemas';
import { describe, expect, it, vi } from 'vitest';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { ASSET_LEDGER_SCHEMAS } from 'src/domains/assets/features/asset-ledger/infrastructure/sqlite/schemas/assetLedger.schema';
import { MARKDOWN_DOCUMENT_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/document.schema';
import { DOCUMENT_COMMENT_SCHEMAS } from 'src/domains/comments/infrastructure/sqlite/commentSchema';
import { PENDING_REVISION_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/blocks/pending-revision.schema';
import { BLOCK_HISTORY_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/blocks/block-history.schema';
import { IMAGE_BLOCK_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/blocks/image.schema';
import {
  MarkdownDocumentNotFoundError,
  MarkdownDocumentService,
  PendingRevisionApplyService,
  writeMarkdownDocumentFromText,
  type MarkdownImporter,
} from 'src/domains/markdown';
import type { MarkdownDocJson, ProseMirrorJsonNode } from 'src/domains/markdown';
import { bindMarkdownDocumentReferences } from 'src/domains/markdown/features/document-references';
import { bindMarkdownImageOwnership } from 'src/domains/markdown/features/image-content';
import { PendingRevisionsService } from '../../persistence';
import { importMarkdownToDocJson } from '../../../normalization/runtime';
import { importPendingMarkdownRootBlock } from '../importPendingMarkdownRootBlock';

it('逐段提议和正式 WASM 导入产生相同的文字、结构、标记与默认属性', async () => {
  const ids = { nextRootBlockId: () => 'root-id', nextBlockId: () => 'block-id', reserveImage() {} };
  for (const text of [
    '00012 浅滩 · 再次复核', '春江花月夜，第一章。', 'Chapter 2', '第３卷：校读（草稿）', 'abc  def',
    '  行首空格', '    四列缩进', '尾随空格  ', '12. 一项', '# 标题', '甲\n乙', 'A &amp; B',
    '[引用](https://example.org)', '**重点**', '==标记==', 'a\tb', '文字🙂',
  ]) {
    const expected = await importMarkdownToDocJson(text, undefined, undefined, ids);
    expect(await importPendingMarkdownRootBlock(text, undefined, null, ids), text).toEqual(expected.docJson?.content[0]);
  }
});


function rootBlock(
  id: string,
  text: string,
  attrs: Record<string, unknown> = {}
): ProseMirrorJsonNode {
  return {
    type: 'rootBlock',
    attrs: { ...attrs, id },
    content: [
      {
        type: 'baseBlock',
        attrs: { id: `${id}-inner` },
        content: text ? [{ type: 'text', text }] : [],
      },
    ],
  };
}

function doc(blocks: ProseMirrorJsonNode[]): MarkdownDocJson {
  return {
    type: 'doc',
    content: blocks,
  };
}

function firstText(block: ProseMirrorJsonNode | undefined): string {
  const inner = block?.content?.[0];
  const textNode = inner?.content?.[0];
  return typeof textNode?.text === 'string' ? textNode.text : '';
}

function setup(initialDoc: MarkdownDocJson): {
  db: Database.Database;
  markdownService: MarkdownDocumentService;
  applyService: PendingRevisionApplyService;
  documentId: string;
} {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  for (const statement of [
    ...CORE_SCHEMAS,
    ...ASSET_LEDGER_SCHEMAS,
    ...MARKDOWN_DOCUMENT_SCHEMAS, ...DOCUMENT_COMMENT_SCHEMAS,
    ...IMAGE_BLOCK_SCHEMAS,
    ...PENDING_REVISION_SCHEMAS,
    ...BLOCK_HISTORY_SCHEMAS,
  ]) {
    db.exec(statement);
  }

  const now = Date.now();
  db.prepare(
    `
    INSERT INTO workspace_nodes (id, project_id, parent_id, type, name, icon, created_at, updated_at)
    VALUES (?, NULL, NULL, 'document', 'doc', NULL, ?, ?)
  `
  ).run('doc-1', now, now);

  const markdownService = new MarkdownDocumentService(db);
  markdownService.createDocument('doc-1', initialDoc);

  const importer: MarkdownImporter = async markdown => ({
    docJson: doc([rootBlock(`imported-${markdown}`, markdown)]),
    blockEvents: [],
  });

  return {
    db,
    markdownService,
    applyService: new PendingRevisionApplyService(markdownService, importer),
    documentId: 'doc-1',
  };
}

function pending(
  service: MarkdownDocumentService,
  documentId: string,
  blockId: string,
  newMarkdown: string,
  operation: 'insert' | 'update' | 'delete',
  meta: Record<string, unknown> = {}
): void {
  service.setPendingRevision(documentId, blockId, newMarkdown, 'tool', {
    ...meta,
    operation,
  });
}

function readDoc(service: MarkdownDocumentService, documentId: string): MarkdownDocJson {
  return service.getDocument(documentId);
}

describe('PendingRevisionApplyService', () => {
  it('单块保存检查旧块、版本和 Pending，容量或身份不合法时回滚，成功可重开', async () => {
    const { db, markdownService, documentId, applyService } = setup(doc([rootBlock('a', '甲'), rootBlock('b', '乙')]));
    try {
      const initial = markdownService.getEditorSnapshot(documentId);
      const replacement = { rootIndex: 1, before: { ...initial.content.content[1] }, after: { ...rootBlock('b', '修改') } };
      const edit = { documentId, expectedVersionNumber: initial.versionNumber, edits: [replacement] };
      const check = () => {};
      expect(await applyService.commitRootEdit({ ...edit, edits: [{ ...replacement, rootIndex: 0 }] }, check)).toEqual({ status: 'stale' });
      await expect(applyService.commitRootEdit({ ...edit, edits: [{ ...replacement, after: { ...rootBlock('a', '重复') } }] }, check)).rejects.toThrow();
      await expect(applyService.commitRootEdit(edit, () => { throw new Error('超过容量'); })).rejects.toThrow('超过容量');
      expect(markdownService.getEditorSnapshot(documentId)).toEqual(initial);
      const changes: number[][] = [];
      const result = await applyService.commitRootEdit(edit, check, (from, to) => changes.push([from, to]));
      expect(result.status).toBe('saved');
      expect(changes).toEqual([[1, 2]]);
      expect(new MarkdownDocumentService(db).getDocument(documentId).content.map(firstText)).toEqual(['甲', '修改']);
      expect(await applyService.commitRootEdit(edit, check)).toEqual({ status: 'stale' });
      pending(markdownService, documentId, 'a', '待审', 'update');
      const fresh = markdownService.getEditorSnapshot(documentId);
      expect(await applyService.commitRootEdit({ ...edit, expectedVersionNumber: 2, edits: [{ ...replacement, before: { ...fresh.content.content[1] } }] }, check))
        .toEqual({ status: 'stale' });
      expect(markdownService.getPendingRevisions(documentId)).toHaveLength(1);
    } finally { db.close(); }
  });

  it('单块保存不重复创建相同版本，不接受非法替换或同版本下损坏的其他块', async () => {
    const { db, markdownService, documentId, applyService } = setup(doc([rootBlock('a', '甲'), rootBlock('b', '乙')]));
    try {
      const initial = markdownService.getEditorSnapshot(documentId);
      const before = { ...initial.content.content[0] };
      const edit = (after: Record<string, unknown>) => ({
        documentId, expectedVersionNumber: initial.versionNumber, edits: [{ rootIndex: 0, before, after }],
      });
      const check = () => {};
      expect(await applyService.commitRootEdit(edit(before), check)).toMatchObject({ status: 'saved', versionNumber: initial.versionNumber });
      await expect(applyService.commitRootEdit(edit({ ...before, content: [{ type: 'invalid' }] }), check)).rejects.toThrow();
      expect(markdownService.getEditorSnapshot(documentId)).toEqual(initial);
      const broken = { type: 'doc', content: [before, { type: 'invalid' }] };
      db.prepare('UPDATE document_versions SET content_json = ? WHERE node_id = ?').run(JSON.stringify(broken), documentId);
      await expect(applyService.commitRootEdit(edit({ ...rootBlock('a', '新正文') }), check)).rejects.toThrow();
      expect(markdownService.getLatestVersion(documentId)?.version_number).toBe(initial.versionNumber);
    } finally { db.close(); }
  });

  it('长文准备期间可并发读，不会覆盖同版本改动或新 Pending，取消时不落库', async () => {
    const roots = Array.from({ length: 1200 }, (_, index) => rootBlock(String(index), '原文'));
    const { db, markdownService, documentId, applyService } = setup(doc(roots));
    try {
      const initial = markdownService.getEditorSnapshot(documentId);
      const edit = {
        documentId, expectedVersionNumber: initial.versionNumber,
        edits: [{ rootIndex: 0, before: { ...initial.content.content[0] }, after: { ...rootBlock('0', '编辑') } }],
      };
      const changes: number[] = [];
      const save = (signal?: AbortSignal) =>
        applyService.commitRootEdit(edit, () => {}, (_, to) => changes.push(to), signal);
      const abort = new AbortController();
      const cancelled = save(abort.signal);
      abort.abort(new Error('取消保存'));
      await expect(cancelled).rejects.toThrow('取消保存');

      const concurrent = save();
      expect(db.inTransaction).toBe(false);
      const sameVersion = markdownService.getEditorSnapshot(documentId);
      expect(sameVersion.versionNumber).toBe(initial.versionNumber);
      // 只改末段文字，保留数据库原有的规范化属性，首段编辑仍可与新快照对齐。
      const last = sameVersion.content.content[1199].content?.[0].content?.[0];
      if (!last) throw new Error('缺少末段文字');
      last.text = '外部改动';
      db.prepare('UPDATE document_versions SET content_json = ? WHERE node_id = ?')
        .run(JSON.stringify(sameVersion.content), documentId);
      expect(await concurrent).toEqual({ status: 'stale' });
      expect(firstText(markdownService.getDocument(documentId).content[1199])).toBe('外部改动');

      const reviewing = save();
      pending(markdownService, documentId, '1', '待审', 'update');
      expect(await reviewing).toEqual({ status: 'stale' });
      expect(markdownService.getPendingRevisions(documentId)).toHaveLength(1);
      expect(changes).toEqual([]);
      expect(markdownService.getLatestVersion(documentId)?.version_number).toBe(initial.versionNumber);

      markdownService.clearPendingRevision(documentId, '1');
      const results = await Promise.all([save(), save()]);
      expect(results.map(result => result.status).sort()).toEqual(['saved', 'stale']);
      expect(changes).toEqual([initial.versionNumber + 1]);
      const final = markdownService.getDocument(documentId);
      expect(firstText(final.content[0])).toBe('编辑');
      expect(firstText(final.content[1199])).toBe('外部改动');
    } finally { db.close(); }
  });

  it('连续原位替换按完整根块计数，忽略历史字数，跨样式英文和删除与全文重算一致', async () => {
    const { db, markdownService, documentId, applyService } = setup(doc([
      rootBlock('a', '旧'), rootBlock('b', '保留'), rootBlock('c', '第三段'),
    ]));
    try {
      for (const text of ['first', 'second']) {
        db.prepare('UPDATE document_versions SET char_count = 999 WHERE node_id = ?').run(documentId);
        const snapshot = markdownService.getEditorSnapshot(documentId);
        const first = rootBlock('a', text);
        first.content?.[0].content?.push({ type: 'text', marks: [{ type: 'bold' }], text: 'Half 文' });
        const third = rootBlock('c', text === 'first' ? '' : '还原');
        const result = await applyService.commitRootEdit({
          documentId, expectedVersionNumber: snapshot.versionNumber,
          edits: [first, third].map((after, i) => ({
            rootIndex: i * 2, before: { ...snapshot.content.content[i * 2] }, after: { ...after },
          })),
        }, () => {});
        expect(result.status).toBe('saved');
        expect(markdownService.getLatestVersion(documentId)?.char_count).toBe(text === 'first' ? 4 : 6);
      }
    } finally { db.close(); }
  });

  it('真实 WASM 导入的嵌套样式可写入修订并接受或拒绝，保留块身份和存储格式', async () => {
    const { db, markdownService, documentId } = setup(doc([rootBlock('b1', 'old')]));
    // 使用默认的真实导入器，覆盖全文块规划、pending 再导入与 SQLite 提交之间的合同。
    const applyService = new PendingRevisionApplyService(markdownService);
    const write = (targetText: string) => writeMarkdownDocumentFromText({
      documentStore: markdownService,
      documentId,
      targetText,
      toolName: 'write_file',
      annotationAdmission: { author: 'AI', meta: { source: 'agent' } },
      touchDocumentUpdatedAt: () => {},
    });

    try {
      await write('**a **b** c**');
      expect(firstText(markdownService.getDocument(documentId).content[0])).toBe('old');
      expect(markdownService.getPendingRevisions(documentId)).toHaveLength(1);

      await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { mode: 'accept' } });
      const saved = markdownService.getDocument(documentId);
      expect(saved.content[0]?.attrs?.id).toBe('b1');
      expect(saved.content[0]?.content?.[0]?.content).toEqual([
        { type: 'text', text: 'a b c', marks: [{ type: 'bold' }] },
      ]);
      expect(markdownService.getPendingRevisions(documentId)).toEqual([]);

      await write('*x *y* z*');
      expect(markdownService.getPendingRevisions(documentId)).toHaveLength(1);
      await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { mode: 'reject' } });
      expect(markdownService.getDocument(documentId)).toEqual(saved);
      expect(markdownService.getPendingRevisions(documentId)).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('accept update 会替换内容并保留 rootBlock id 与既有 attrs', async () => {
    const { markdownService, applyService, documentId } = setup(
      doc([rootBlock('b1', 'old', { backgroundColor: 'blue_bg' })])
    );
    pending(markdownService, documentId, 'b1', 'new', 'update');

    const result = await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { mode: 'accept' } });

    expect(result.content.content).toHaveLength(1);
    expect(result.content.content[0]?.attrs?.id).toBe('b1');
    expect(result.content.content[0]?.attrs?.backgroundColor).toBe('blue_bg');
    expect(firstText(result.content.content[0])).toBe('new');
    expect(markdownService.getPendingRevisions(documentId)).toHaveLength(0);
  });

  it('accept insert 会填充占位块并保留占位块 id', async () => {
    const { markdownService, applyService, documentId } = setup(
      doc([rootBlock('anchor', 'anchor'), rootBlock('inserted-block', '')])
    );
    pending(markdownService, documentId, 'inserted-block', 'inserted text', 'insert');

    const result = await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { mode: 'accept' } });

    expect(result.content.content.map(block => block.attrs?.id)).toEqual([
      'anchor',
      'inserted-block',
    ]);
    expect(firstText(result.content.content[1])).toBe('inserted text');
  });

  it('accept delete 会删除目标 rootBlock', async () => {
    const { markdownService, applyService, documentId } = setup(
      doc([rootBlock('keep', 'keep'), rootBlock('remove', 'remove')])
    );
    pending(markdownService, documentId, 'remove', '', 'delete');

    const result = await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { mode: 'accept' } });

    expect(result.content.content.map(block => block.attrs?.id)).toEqual(['keep']);
    expect(markdownService.getPendingRevisions(documentId)).toHaveLength(0);
  });

  it('accept 混合 update/insert/delete 时保持文档顺序', async () => {
    const { markdownService, applyService, documentId } = setup(
      doc([
        rootBlock('b0', 'b0'),
        rootBlock('u1', 'old u1'),
        rootBlock('i1', ''),
        rootBlock('d1', 'delete me'),
        rootBlock('u2', 'old u2'),
      ])
    );
    pending(markdownService, documentId, 'u1', 'new u1', 'update');
    pending(markdownService, documentId, 'i1', 'new insert', 'insert');
    pending(markdownService, documentId, 'd1', '', 'delete');
    pending(markdownService, documentId, 'u2', 'new u2', 'update');

    const result = await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { mode: 'accept' } });

    expect(result.content.content.map(block => block.attrs?.id)).toEqual(['b0', 'u1', 'i1', 'u2']);
    expect(result.content.content.map(block => firstText(block))).toEqual([
      'b0',
      'new u1',
      'new insert',
      'new u2',
    ]);
  });

  it('accept 同锚点连续 insert 时尊重占位块既有顺序', async () => {
    const { markdownService, applyService, documentId } = setup(
      doc([
        rootBlock('anchor', 'anchor'),
        rootBlock('i1', ''),
        rootBlock('i2', ''),
        rootBlock('i3', ''),
      ])
    );
    pending(markdownService, documentId, 'i1', 'first', 'insert', { anchorBlockId: 'anchor' });
    pending(markdownService, documentId, 'i2', 'second', 'insert', { anchorBlockId: 'anchor' });
    pending(markdownService, documentId, 'i3', 'third', 'insert', { anchorBlockId: 'anchor' });

    const result = await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { mode: 'accept' } });

    expect(result.content.content.map(block => firstText(block))).toEqual([
      'anchor',
      'first',
      'second',
      'third',
    ]);
  });

  it('accept citation pending 时会把 hydration 注入 CitationNode', async () => {
    const { markdownService, documentId, db } = setup(doc([rootBlock('b1', 'old')]));
    const importer: MarkdownImporter = async () => ({
      docJson: doc([rootBlock('imported', '引用 [@Abc234]')]),
      blockEvents: [],
    });
    const applyService = new PendingRevisionApplyService(markdownService, importer);

    pending(markdownService, documentId, 'b1', '引用 [@Abc234]', 'update', {
      citation_hydration: {
        Abc234: {
          docId: 'kb-doc',
          blockId: 'kb-block',
          title: '引用标题',
          snippet: '引用片段',
          kbId: 'kb-1',
        },
      },
    });

    const result = await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { mode: 'accept' } });
    db.close();

    const inlineNodes = result.content.content[0]?.content?.[0]?.content ?? [];
    const citationNode = inlineNodes.find(node => node.type === 'citationNode');
    expect(citationNode?.attrs).toMatchObject({
      ref: 'Abc234',
      sourceId: 'kb-doc',
      blockId: 'kb-block',
      title: '引用标题',
      snippet: '引用片段',
    });
  });

  it('accept 标准 Markdown 链接 pending 时按 URL hydration 注入 CitationNode', async () => {
    const { markdownService, documentId, db } = setup(doc([rootBlock('b1', 'old')]));
    const importer: MarkdownImporter = async () => ({
      docJson: {
        type: 'doc',
        content: [{
          type: 'rootBlock',
          attrs: { id: 'imported' },
          content: [{
            type: 'baseBlock',
            attrs: { id: 'imported-inner' },
            content: [{
              type: 'text',
              text: '官方报告',
              marks: [{ type: 'link', attrs: { href: 'https://example.com/report', title: null } }],
            }],
          }],
        }],
      },
      blockEvents: [],
    });
    const applyService = new PendingRevisionApplyService(markdownService, importer);

    pending(markdownService, documentId, 'b1', '[官方报告](https://example.com/report)', 'update', {
      citation_link_hydration: {
        'https://example.com/report': {
          ref: 'Abc234',
          data: {
            sourceType: 'web',
            url: 'https://example.com/report',
            title: '官方报告',
            snippet: '报告快照',
          },
        },
      },
    });

    const result = await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { mode: 'accept' } });
    db.close();

    const citationNode = result.content.content[0]?.content?.[0]?.content?.[0];
    expect(citationNode).toMatchObject({
      type: 'citationNode',
      attrs: {
        ref: 'Abc234',
        sourceType: 'web',
        url: 'https://example.com/report',
      },
    });
  });

  it.each([
    {
      label: 'citation token',
      markdown: '引用 [@Abc234]',
      metadata: { citation_hydration: {
        Abc234: { title: '引用标题', snippet: '快照', authors: ['Alice', 42] },
      } },
      error: 'citation_hydration 存在非法条目: blockId=b1, refs=Abc234',
    },
    {
      label: 'URL link',
      markdown: '[引用](https://example.com/report)',
      metadata: { citation_link_hydration: {
        'https://example.com/report': { ref: 'Abc234',
          data: { title: '引用标题', snippet: '快照', authors: ['Alice', 42] } },
      } },
      error: 'citation_link_hydration 存在非法条目: blockId=b1, urls=https://example.com/report',
    },
  ])('共享准入仍在接受 $label 的非法来源前拒绝，保留正文与 Pending', async fixture => {
    const { markdownService, applyService, documentId, db } = setup(doc([rootBlock('b1', 'old')]));
    try {
      pending(markdownService, documentId, 'b1', fixture.markdown, 'update', fixture.metadata);
      const beforeDocument = markdownService.getDocument(documentId);
      const beforeVersion = markdownService.getLatestVersion(documentId);
      const beforePending = markdownService.getPendingRevisions(documentId);
      await expect(applyService.commitEditorRevision({
        ...editorRequest(markdownService, documentId), decision: { mode: 'accept' },
      })).rejects.toThrow(`[PendingRevisionApplyService] ${fixture.error}`);
      expect(markdownService.getDocument(documentId)).toEqual(beforeDocument);
      expect(markdownService.getLatestVersion(documentId)).toEqual(beforeVersion);
      expect(markdownService.getPendingRevisions(documentId)).toEqual(beforePending);
    } finally {
      db.close();
    }
  });

  it('accept Link pending 后持久化 href/title，重新读取仍可通过正式 schema', async () => {
    const { markdownService, documentId } = setup(doc([rootBlock('b1', 'old')]));
    const importer: MarkdownImporter = async () => ({
      docJson: {
        type: 'doc',
        content: [
          {
            type: 'rootBlock',
            attrs: { id: 'imported' },
            content: [
              {
                type: 'baseBlock',
                attrs: { id: 'imported-inner' },
                content: [
                  {
                    type: 'text',
                    text: '链接',
                    marks: [
                      {
                        type: 'link',
                        attrs: { href: 'https://example.com', title: '示例' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      blockEvents: [],
    });
    const applyService = new PendingRevisionApplyService(markdownService, importer);
    pending(markdownService, documentId, 'b1', '[链接](https://example.com)', 'update');

    await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { mode: 'accept' } });
    const persistedMarks = readDoc(markdownService, documentId).content[0]?.content?.[0]
      ?.content?.[0]?.marks;

    expect(persistedMarks).toEqual([
      {
        type: 'link',
        attrs: { href: 'https://example.com', title: '示例' },
      },
    ]);
    expect(markdownService.getPendingRevisions(documentId)).toHaveLength(0);
  });

  it('accept 1000 块时一次性合并并清空 pending', async () => {
    const blocks = Array.from({ length: 1000 }, (_, index) =>
      rootBlock(`b${index}`, `old ${index}`)
    );
    const { db, markdownService, documentId } = setup(doc(blocks));
    const applyService = new PendingRevisionApplyService(markdownService);
    const hydrate = vi.spyOn(markdownService, 'hydratePendingDocumentReferences');
    // 本例验证一次性接受真实 SQLite 中的千条 Pending；准备数据不重复执行千次全文块存在校验。
    // 单条写入仍由其余业务用例覆盖，接受入口和默认超时保持不变。
    const pendingStore = new PendingRevisionsService(db);
    for (let index = 0; index < 1000; index += 1) {
      pendingStore.setPendingRevision({ documentId, blockId: `b${index}`, newMarkdown: `new ${index}`,
        source: 'tool', meta: { operation: 'update', toolName: 'write_file', listSeparatorBefore: null } });
    }

    const result = await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { mode: 'accept' } });

    expect(hydrate).not.toHaveBeenCalled();
    expect(firstText(result.content.content[999])).toBe('new 999');
    expect(markdownService.getPendingRevisions(documentId)).toHaveLength(0);
  });

  it('批量接受中有损坏的引用绑定时，不提交前面的普通提议，也不清理待审', async () => {
    const { db, markdownService, documentId } = setup(doc([rootBlock('a', '甲'), rootBlock('b', '乙')]));
    const store = new PendingRevisionsService(db);
    store.setPendingRevision({ documentId, blockId: 'a', newMarkdown: '新甲', source: 'tool', meta: { operation: 'update' } });
    store.setPendingRevision({ documentId, blockId: 'b', newMarkdown: '新乙', source: 'tool',
      meta: { operation: 'update', document_reference_bindings: null } });
    const before = editorRequest(markdownService, documentId);
    const service = new PendingRevisionApplyService(markdownService);

    await expect(service.commitEditorRevision({ ...before, decision: { mode: 'accept' } }))
      .rejects.toThrow('Pending document reference bindings must be an array');
    expect(editorRequest(markdownService, documentId)).toEqual(before);
    expect(markdownService.getPendingRevisions(documentId)).toHaveLength(2);
  });

  it('reject insert 会删除占位块', async () => {
    const { markdownService, applyService, documentId } = setup(
      doc([rootBlock('anchor', 'anchor'), rootBlock('inserted-block', '')])
    );
    pending(markdownService, documentId, 'inserted-block', 'inserted text', 'insert');

    const result = await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { mode: 'reject' } });

    expect(result.content.content.map(block => block.attrs?.id)).toEqual(['anchor']);
    expect(markdownService.getPendingRevisions(documentId)).toHaveLength(0);
  });

  it('reject update/delete 不改正文，只清空 pending', async () => {
    const { markdownService, applyService, documentId } = setup(
      doc([rootBlock('u1', 'old update'), rootBlock('d1', 'old delete')])
    );
    pending(markdownService, documentId, 'u1', 'new update', 'update');
    pending(markdownService, documentId, 'd1', '', 'delete');

    const result = await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { mode: 'reject' } });

    expect(result.content.content.map(block => firstText(block))).toEqual([
      'old update',
      'old delete',
    ]);
    expect(markdownService.getPendingRevisions(documentId)).toHaveLength(0);
  });

  it('损坏的 Pending 指向不存在的块时拒绝整次提交', async () => {
    const { markdownService, applyService, documentId, db } = setup(doc([rootBlock('b1', 'old')]));
    pending(markdownService, documentId, 'b1', 'new', 'update');
    db.prepare(
      `
      INSERT INTO markdown_block_pending_revisions (
        id, document_node_id, target_block_id, new_markdown, source, operation, meta_json, created_at
      ) VALUES (?, ?, ?, ?, 'tool', 'update', ?, ?)
    `
    ).run(
      'ghost-pending',
      documentId,
      'ghost',
      'ghost text',
      JSON.stringify({ operation: 'update' }),
      Date.now()
    );

    await expect(applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { mode: 'accept' } })).rejects.toThrow();

    expect(firstText(readDoc(markdownService, documentId).content[0])).toBe('old');
    expect(markdownService.getPendingRevisions(documentId)).toHaveLength(2);
  });

  it('解析部分决策时会话已结束，保留原正文和完整 Pending', async () => {
    const { markdownService, documentId, db } = setup(doc([rootBlock('b1', 'old')]));
    try {
      pending(markdownService, documentId, 'b1', 'new', 'update');
      const controller = new AbortController();
      const apply = new PendingRevisionApplyService(markdownService, async markdown => {
        controller.abort(new Error('closed'));
        return { docJson: doc([rootBlock('b1', markdown)]), blockEvents: [] };
      });
      const before = markdownService.getEditorSnapshot(documentId);
      await expect(apply.commitEditorRevision({
        ...editorRequest(markdownService, documentId),
        decision: { mode: 'resolve', blockId: 'b1', remainingMarkdown: 'remaining' },
      }, undefined, { signal: controller.signal })).rejects.toThrow('closed');
      expect(markdownService.getEditorSnapshot(documentId)).toEqual(before);
    } finally { db.close(); }
  });

  it('预解析失败时不更新正文也不清 pending', async () => {
    const { markdownService, documentId } = setup(doc([rootBlock('b1', 'old')]));
    const failingImporter: MarkdownImporter = async () => {
      throw new Error('parser failed');
    };
    const applyService = new PendingRevisionApplyService(markdownService, failingImporter);
    pending(markdownService, documentId, 'b1', 'new', 'update');

    await expect(applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { mode: 'accept' } })).rejects.toThrow();
    const afterDoc = readDoc(markdownService, documentId);

    expect(firstText(afterDoc.content[0])).toBe('old');
    expect(markdownService.getPendingRevisions(documentId)).toHaveLength(1);
  });

  it('最终合并文档含未知 mark 时在事务提交前失败，并保留正文与 pending', async () => {
    const { markdownService, documentId } = setup(doc([rootBlock('b1', 'old')]));
    const invalidImporter: MarkdownImporter = async () => ({
      docJson: {
        type: 'doc',
        content: [
          {
            type: 'rootBlock',
            attrs: { id: 'imported' },
            content: [
              {
                type: 'baseBlock',
                attrs: { id: 'imported-inner' },
                content: [
                  {
                    type: 'text',
                    text: 'invalid',
                    marks: [{ type: 'unknownMark' }],
                  },
                ],
              },
            ],
          },
        ],
      },
      blockEvents: [],
    });
    const applyService = new PendingRevisionApplyService(markdownService, invalidImporter);
    pending(markdownService, documentId, 'b1', 'new', 'update');

    await expect(applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { mode: 'accept' } })).rejects.toThrow();

    expect(firstText(readDoc(markdownService, documentId).content[0])).toBe('old');
    expect(markdownService.getPendingRevisions(documentId)).toHaveLength(1);
  });

  it('accept 后重新读取文档能拿到合并后的内容', async () => {
    const { markdownService, applyService, documentId } = setup(doc([rootBlock('b1', 'old')]));
    pending(markdownService, documentId, 'b1', 'new', 'update');

    await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { mode: 'accept' } });
    const persistedDoc = readDoc(markdownService, documentId);

    expect(firstText(persistedDoc.content[0])).toBe('new');
    expect(markdownService.getPendingRevisions(documentId)).toHaveLength(0);
  });

  it('single accept update 只合并目标块并清理对应 pending', async () => {
    const { markdownService, applyService, documentId } = setup(
      doc([rootBlock('b1', 'old 1', { backgroundColor: 'blue_bg' }), rootBlock('b2', 'old 2')])
    );
    pending(markdownService, documentId, 'b1', 'new 1', 'update');
    pending(markdownService, documentId, 'b2', 'new 2', 'update');

    await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { blockId: 'b1', mode: 'accept' } });
    const persistedDoc = readDoc(markdownService, documentId);

    expect(firstText(persistedDoc.content[0])).toBe('new 1');
    expect(persistedDoc.content[0]?.attrs?.id).toBe('b1');
    expect(persistedDoc.content[0]?.attrs?.backgroundColor).toBe('blue_bg');
    expect(firstText(persistedDoc.content[1])).toBe('old 2');
    expect(
      markdownService.getPendingRevisions(documentId).map(item => item.target_block_id)
    ).toEqual(['b2']);
  });

  it('single reject update 不改正文，只清理目标 pending', async () => {
    const { markdownService, applyService, documentId } = setup(
      doc([rootBlock('b1', 'old 1'), rootBlock('b2', 'old 2')])
    );
    pending(markdownService, documentId, 'b1', 'new 1', 'update');
    pending(markdownService, documentId, 'b2', 'new 2', 'update');

    await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { blockId: 'b1', mode: 'reject' } });
    const persistedDoc = readDoc(markdownService, documentId);

    expect(firstText(persistedDoc.content[0])).toBe('old 1');
    expect(firstText(persistedDoc.content[1])).toBe('old 2');
    expect(
      markdownService.getPendingRevisions(documentId).map(item => item.target_block_id)
    ).toEqual(['b2']);
  });

  it('single reject insert 会删除插入占位块但保留其他 pending', async () => {
    const { markdownService, applyService, documentId } = setup(
      doc([rootBlock('anchor', 'anchor'), rootBlock('i1', ''), rootBlock('b2', 'old 2')])
    );
    pending(markdownService, documentId, 'i1', 'inserted', 'insert');
    pending(markdownService, documentId, 'b2', 'new 2', 'update');

    await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { blockId: 'i1', mode: 'reject' } });
    const persistedDoc = readDoc(markdownService, documentId);

    expect(persistedDoc.content.map(block => block.attrs?.id)).toEqual(['anchor', 'b2']);
    expect(
      markdownService.getPendingRevisions(documentId).map(item => item.target_block_id)
    ).toEqual(['b2']);
  });

  it('single accept delete 会删除目标块但保留其他 pending', async () => {
    const { markdownService, applyService, documentId } = setup(
      doc([rootBlock('keep', 'keep'), rootBlock('remove', 'remove'), rootBlock('b2', 'old 2')])
    );
    pending(markdownService, documentId, 'remove', '', 'delete');
    pending(markdownService, documentId, 'b2', 'new 2', 'update');

    await applyService.commitEditorRevision({ ...editorRequest(markdownService, documentId), decision: { blockId: 'remove', mode: 'accept' } });
    const persistedDoc = readDoc(markdownService, documentId);

    expect(persistedDoc.content.map(block => block.attrs?.id)).toEqual(['keep', 'b2']);
    expect(
      markdownService.getPendingRevisions(documentId).map(item => item.target_block_id)
    ).toEqual(['b2']);
  });
});

function editorRequest(service: MarkdownDocumentService, documentId: string) {
  const version = service.getLatestVersion(documentId);
  if (!version) throw new Error('Missing test document');
  return { documentId, expectedVersionNumber: version.version_number,
    expectedPending: service.getPendingRevisions(documentId).map(({ id, revision }) => ({ id, revision })),
    baseline: service.getDocument(documentId) };
}

it('Editor 提交保留其他块的本地编辑，并原子接受指定 Pending', async () => {
  const { markdownService: store, applyService, documentId } = setup(doc([rootBlock('b1', 'old'), rootBlock('b2', 'second')]));
  pending(store, documentId, 'b1', 'accepted', 'update');
  const request = editorRequest(store, documentId);
  const snapshot = await applyService.commitEditorRevision({ ...request,
    baseline: doc([rootBlock('b1', 'old'), rootBlock('b2', 'local draft')]), decision: { mode: 'accept', blockId: 'b1' } });
  expect(snapshot.pendingRevisions).toEqual([]);
  expect(readDoc(store, documentId).content.map(firstText)).toEqual(['accepted', 'local draft']);
});

it('审阅期间用户改过并已保存的块，接受时保留用户输入：按 Editor 合并结果落库，其他块仍按提议替换', async () => {
  // 提议按 "old" 生成；用户在审阅期间把该块改成 "old 本地" 并已自动保存。
  const { markdownService: store, applyService, documentId } = setup(doc([rootBlock('b1', 'old 本地'), rootBlock('b2', 'second')]));
  pending(store, documentId, 'b1', 'new', 'update');
  pending(store, documentId, 'b2', 'second accepted', 'update');
  const snapshot = await applyService.commitEditorRevision({ ...editorRequest(store, documentId),
    baseline: doc([rootBlock('b1', 'new 本地'), rootBlock('b2', 'second')]), decision: { mode: 'accept', mergedBlockIds: ['b1'] } });
  expect(snapshot.pendingRevisions).toEqual([]);
  expect(readDoc(store, documentId).content.map(firstText)).toEqual(['new 本地', 'second accepted']);
});

it('按已读版本合并提议内输入与批注，回执超限时一并回滚，再提交只新增一个版本', async () => {
  const { markdownService: store, applyService, documentId } = setup(doc([rootBlock('b1', '原文'), rootBlock('b2', '乙')]));
  pending(store, documentId, 'b1', '提议', 'update');
  pending(store, documentId, 'b2', '第二处', 'update');
  const { baseline, ...expected } = editorRequest(store, documentId);
  const annotation = createMarkdownAnnotation({
    id: 'review', content: '校对', author: '我', timestamp: '2026-12-01T00:00:00Z', meta: { source: 'manual' },
  });
  const request: MarkdownRevisionSubmission = {
    ...expected, useStoredBaseline: true, acceptJsonBytes: true,
    baselineEdits: [{ rootIndex: 0, before: { ...baseline.content[0] },
      after: { ...rootBlock('b1', '提议与输入', { annotations: [annotation] }) } }],
    decision: { mode: 'accept', mergedBlockIds: ['b1'] },
  };
  const submit = (checkSnapshot?: () => void) => applyService.commitEditorRevision(request, undefined, { checkSnapshot });
  await expect(submit(() => { throw new Error('回执超限'); })).rejects.toThrow('回执超限');
  expect(editorRequest(store, documentId)).toEqual({ ...expected, baseline });
  const saved = await submit();
  expect(saved.versionNumber).toBe(expected.expectedVersionNumber + 1);
  expect(saved.pendingRevisions).toEqual([]);
  const rows = readDoc(store, documentId).content;
  expect(rows.map(firstText)).toEqual(['提议与输入', '第二处']);
  expect(rows[0].attrs?.annotations).toEqual([annotation]);
});

it('合并接受只能针对本次选中的非删除提议，失败保留正文与 Pending', async () => {
  const { markdownService: store, applyService, documentId } = setup(doc([rootBlock('b1', 'old'), rootBlock('b2', 'gone')]));
  pending(store, documentId, 'b1', 'new', 'update');
  pending(store, documentId, 'b2', '', 'delete');
  const request = editorRequest(store, documentId);
  await expect(applyService.commitEditorRevision({ ...request,
    decision: { mode: 'accept', blockId: 'b1', mergedBlockIds: ['b2'] } })).rejects.toThrow('待处理修订已不存在');
  await expect(applyService.commitEditorRevision({ ...request,
    decision: { mode: 'accept', mergedBlockIds: ['b2'] } })).rejects.toThrow('删除提议');
  expect(readDoc(store, documentId).content.map(firstText)).toEqual(['old', 'gone']);
  expect(store.getPendingRevisions(documentId)).toHaveLength(2);
});

it('相同 Pending ID 的旧 revision 不可提交，失败保留全部数据', async () => {
  const { markdownService: store, applyService, documentId } = setup(doc([rootBlock('b1', 'old')]));
  pending(store, documentId, 'b1', 'first', 'update');
  const request = editorRequest(store, documentId);
  pending(store, documentId, 'b1', 'second', 'update');
  await expect(applyService.commitEditorRevision({ ...request, decision: { mode: 'accept' } })).rejects.toThrow('已更新');
  expect(readDoc(store, documentId).content.map(firstText)).toEqual(['old']);
  expect(store.getPendingRevisions(documentId)[0]?.new_markdown).toBe('second');
});

it('准备 Markdown 时发生并发更新，事务再次校验 revision', async () => {
  const { markdownService: store, documentId } = setup(doc([rootBlock('b1', 'old')]));
  pending(store, documentId, 'b1', 'first', 'update');
  const apply = new PendingRevisionApplyService(store, async markdown => {
    pending(store, documentId, 'b1', 'second', 'update');
    return { docJson: doc([rootBlock('new', markdown)]), blockEvents: [] };
  });
  await expect(apply.commitEditorRevision({ ...editorRequest(store, documentId), decision: { mode: 'accept' } })).rejects.toThrow('已更新');
  expect(readDoc(store, documentId).content.map(firstText)).toEqual(['old']);
});

it('准备 Markdown 时文档被删除，报告文档已不存在', async () => {
  const { db, markdownService: store, documentId } = setup(doc([rootBlock('b1', 'old')]));
  pending(store, documentId, 'b1', 'new', 'update');
  const apply = new PendingRevisionApplyService(store, async markdown => {
    db.prepare('DELETE FROM workspace_nodes WHERE id = ?').run(documentId);
    return { docJson: doc([rootBlock('new', markdown)]), blockEvents: [] };
  });
  await expect(apply.commitEditorRevision({ ...editorRequest(store, documentId), decision: { mode: 'accept' } }))
    .rejects.toThrow(MarkdownDocumentNotFoundError);
});

it('部分接受将已接受基线和剩余 Pending 同时落库，ID 不变', async () => {
  const { markdownService: store, applyService, documentId } = setup(doc([rootBlock('b1', 'old')]));
  pending(store, documentId, 'b1', 'old first second', 'update');
  const request = editorRequest(store, documentId);
  const result = await applyService.commitEditorRevision({ ...request,
    baseline: doc([rootBlock('b1', 'old first')]), decision: { mode: 'resolve', blockId: 'b1', remainingMarkdown: 'old first second' } });
  expect(result.pendingRevisions[0]).toMatchObject({ id: request.expectedPending[0]?.id, revision: 2 });
  expect(readDoc(store, documentId).content.map(firstText)).toEqual(['old first']);
});

it('非法基线以及同块未保存编辑都不能被 Accept 覆盖', async () => {
  const { markdownService: store, applyService, documentId } = setup(doc([rootBlock('b1', 'old')]));
  pending(store, documentId, 'b1', 'suggestion', 'update');
  const request = editorRequest(store, documentId);
  await expect(applyService.commitEditorRevision({ ...request, baseline: { type: 'unknown' } })).rejects.toThrow();
  await expect(applyService.commitEditorRevision({ ...request, baseline: doc([rootBlock('b1', 'local')]), decision: { mode: 'accept' } })).rejects.toThrow('同一块');
  expect(store.getPendingRevisions(documentId)).toHaveLength(1);
  expect(readDoc(store, documentId).content.map(firstText)).toEqual(['old']);
});

it('部分拒绝 delete 后剩余提议变成 update，接受剩余不会删除已保留文字', async () => {
  const { markdownService: store, applyService, documentId } = setup(doc([rootBlock('b1', 'first second')]));
  pending(store, documentId, 'b1', '', 'delete');
  await applyService.commitEditorRevision({ ...editorRequest(store, documentId),
    decision: { mode: 'resolve', blockId: 'b1', remainingMarkdown: 'first' } });
  expect(store.getPendingRevisions(documentId)[0]?.operation).toBe('update');
  await applyService.commitEditorRevision({ ...editorRequest(store, documentId), decision: { mode: 'accept' } });
  expect(readDoc(store, documentId).content.map(firstText)).toEqual(['first']);
});

it('部分接受 insert 后剩余提议变成 update，拒绝剩余保留已接受的内容', async () => {
  const { markdownService: store, applyService, documentId } = setup(doc([rootBlock('b1', '')]));
  pending(store, documentId, 'b1', 'first second', 'insert');
  await applyService.commitEditorRevision({ ...editorRequest(store, documentId), baseline: doc([rootBlock('b1', 'first')]),
    decision: { mode: 'resolve', blockId: 'b1', remainingMarkdown: 'first second' } });
  expect(store.getPendingRevisions(documentId)[0]?.operation).toBe('update');
  await applyService.commitEditorRevision({ ...editorRequest(store, documentId), decision: { mode: 'reject' } });
  expect(readDoc(store, documentId).content.map(firstText)).toEqual(['first']);
});

it('全部删除最后一个块和行内拒绝最后一个 insert 都保留新的可编辑空文档', async () => {
  for (const operation of ['delete', 'insert'] as const) {
    const { markdownService: store, applyService, documentId } = setup(doc([rootBlock('b1', operation === 'delete' ? 'old' : '')]));
    pending(store, documentId, 'b1', operation === 'delete' ? '' : 'new', operation);
    const result = await applyService.commitEditorRevision({ ...editorRequest(store, documentId),
      decision: operation === 'delete' ? { mode: 'accept' } : { mode: 'resolve', blockId: 'b1', remainingMarkdown: null } });
    expect(result.content.content).toHaveLength(1);
    expect(result.content.content[0]?.attrs?.id).not.toBe('b1');
    expect(firstText(result.content.content[0])).toBe('');
    expect(result.pendingRevisions).toEqual([]);
  }
});

it('用户在 insert 占位块输入后，直接拒绝或先保存再拒绝都保留用户正文', async () => {
  for (const saveFirst of [false, true]) {
    const { markdownService: store, applyService, documentId } = setup(doc([rootBlock('b1', '')]));
    pending(store, documentId, 'b1', 'suggestion', 'insert');
    const original = store.getPendingRevisions(documentId)[0];
    const baseline = doc([rootBlock('b1', 'local draft')]);
    if (saveFirst) {
      await applyService.commitEditorRevision({ ...editorRequest(store, documentId), baseline });
      expect(store.getPendingRevisions(documentId)[0]).toMatchObject({ id: original?.id, revision: 2, operation: 'update' });
    }
    await applyService.commitEditorRevision({ ...editorRequest(store, documentId), baseline, decision: { mode: 'reject' } });
    expect(readDoc(store, documentId).content.map(firstText)).toEqual(['local draft']);
    expect(store.getPendingRevisions(documentId)).toEqual([]);
  }
});

it('单块 Pending 解析成多块时拒绝提交，不截断内容或清空 Pending', async () => {
  const { markdownService: store, documentId } = setup(doc([rootBlock('b1', 'old')]));
  pending(store, documentId, 'b1', 'one\n\ntwo', 'update');
  const apply = new PendingRevisionApplyService(store, async () => ({ docJson: doc([rootBlock('one', 'one'), rootBlock('two', 'two')]), blockEvents: [] }));
  await expect(apply.commitEditorRevision({ ...editorRequest(store, documentId), decision: { mode: 'accept' } })).rejects.toThrow('一个 rootBlock');
  expect(readDoc(store, documentId).content.map(firstText)).toEqual(['old']);
  expect(store.getPendingRevisions(documentId)).toHaveLength(1);
});

it('显示用 revisionMark 不可被当作正文基线提交', async () => {
  const { markdownService: store, applyService, documentId } = setup(doc([rootBlock('b1', 'old')]));
  pending(store, documentId, 'b1', 'suggestion', 'update');
  const baseline = doc([rootBlock('b1', 'projected')]);
  const text = baseline.content[0]?.content?.[0]?.content?.[0];
  if (!text) throw new Error('Missing fixture text');
  text.marks = [{ type: 'revisionMark', attrs: { revisionId: 'view-only', changeType: 'insert', source: 'ai' } }];
  await expect(applyService.commitEditorRevision({ ...editorRequest(store, documentId), baseline })).rejects.toThrow('显示标记');
  expect(readDoc(store, documentId).content.map(firstText)).toEqual(['old']);
  expect(store.getPendingRevisions(documentId)).toHaveLength(1);
});

it('批量 Accept All / Reject All 在事务末尾仅执行一次引用与图片归属对账', async () => {
  const blocks = Array.from({ length: 120 }, (_, i) => rootBlock(`b${i}`, `old ${i}`));
  const { db, markdownService: store, applyService, documentId } = setup(doc(blocks));
  try {
    let refReplaceCalls = 0;
    let imgReconcileCalls = 0;
    bindMarkdownDocumentReferences(db, {
      project: () => { throw new Error('unused'); },
      admit: () => { throw new Error('unused'); },
      hydrate: (content: unknown) => content as never,
      assertBindings: () => {},
      replace: () => { refReplaceCalls += 1; },
    } as never);
    bindMarkdownImageOwnership(db, {
      hasManagedImages: () => true,
      reconcile: () => { imgReconcileCalls += 1; },
    });

    const pendingStore = new PendingRevisionsService(db);
    for (let i = 0; i < 120; i += 1) {
      pendingStore.setPendingRevision({
        documentId,
        blockId: `b${i}`,
        newMarkdown: `new ${i}`,
        source: 'tool',
        meta: { operation: 'update' },
      });
    }

    const beforeRejectVersion = store.getLatestVersion(documentId)!.version_number;
    const rejected = await applyService.commitEditorRevision({
      ...editorRequest(store, documentId),
      decision: { mode: 'reject' },
    });
    expect(rejected.versionNumber).toBe(beforeRejectVersion);
    expect(rejected.pendingRevisions).toEqual([]);
    expect(refReplaceCalls).toBe(1);
    expect(imgReconcileCalls).toBe(1);

    // 重新写入 120 条待审后一次性全部接受
    for (let i = 0; i < 120; i += 1) {
      pendingStore.setPendingRevision({
        documentId,
        blockId: `b${i}`,
        newMarkdown: `accepted ${i}`,
        source: 'tool',
        meta: { operation: 'update' },
      });
    }
    refReplaceCalls = 0;
    imgReconcileCalls = 0;

    const accepted = await applyService.commitEditorRevision({
      ...editorRequest(store, documentId),
      decision: { mode: 'accept' },
    });
    expect(accepted.versionNumber).toBe(beforeRejectVersion + 1);
    expect(accepted.pendingRevisions).toEqual([]);
    expect(firstText(accepted.content.content[0])).toBe('accepted 0');
    expect(firstText(accepted.content.content[119])).toBe('accepted 119');
    expect(refReplaceCalls).toBe(1);
    expect(imgReconcileCalls).toBe(1);
  } finally {
    db.close();
  }
});

it('批量提交末尾对账失败时完整回滚正文版本与全部待审清理', async () => {
  const { db, markdownService: store, applyService, documentId } = setup(
    doc([rootBlock('b1', 'old 1'), rootBlock('b2', 'old 2')])
  );
  try {
    pending(store, documentId, 'b1', 'new 1', 'update');
    pending(store, documentId, 'b2', 'new 2', 'update');
    const beforeVersion = store.getLatestVersion(documentId)!.version_number;

    bindMarkdownDocumentReferences(db, {
      project: () => { throw new Error('unused'); },
      admit: () => { throw new Error('unused'); },
      hydrate: (content: unknown) => content as never,
      assertBindings: () => {},
      replace: () => { throw new Error('reference_reconcile_failed'); },
    } as never);

    await expect(
      applyService.commitEditorRevision({
        ...editorRequest(store, documentId),
        decision: { mode: 'accept' },
      })
    ).rejects.toThrow('reference_reconcile_failed');

    expect(store.getLatestVersion(documentId)!.version_number).toBe(beforeVersion);
    expect(readDoc(store, documentId).content.map(firstText)).toEqual(['old 1', 'old 2']);
    expect(store.getPendingRevisions(documentId)).toHaveLength(2);
  } finally {
    db.close();
  }
});

it('多块 insert 占位块同时被编辑保存后全部升级为 update 且仅对账一次', async () => {
  const { db, markdownService: store, applyService, documentId } = setup(
    doc([rootBlock('i1', ''), rootBlock('i2', ''), rootBlock('i3', '')])
  );
  try {
    pending(store, documentId, 'i1', 's1', 'insert');
    pending(store, documentId, 'i2', 's2', 'insert');
    pending(store, documentId, 'i3', 's3', 'insert');
    let refReplaceCalls = 0;
    bindMarkdownDocumentReferences(db, {
      project: () => { throw new Error('unused'); },
      admit: () => { throw new Error('unused'); },
      hydrate: (content: unknown) => content as never,
      assertBindings: () => {},
      replace: () => { refReplaceCalls += 1; },
    } as never);

    const request = editorRequest(store, documentId);
    const result = await applyService.commitEditorRevision({
      ...request,
      baseline: doc([rootBlock('i1', 'typed 1'), rootBlock('i2', 'typed 2'), rootBlock('i3', '')]),
    });

    expect(refReplaceCalls).toBe(1);
    const byBlock = new Map(result.pendingRevisions.map(p => [p.blockId, p]));
    expect(byBlock.get('i1')).toMatchObject({ operation: 'update', revision: 2 });
    expect(byBlock.get('i2')).toMatchObject({ operation: 'update', revision: 2 });
    expect(byBlock.get('i3')).toMatchObject({ operation: 'insert', revision: 1 });
  } finally {
    db.close();
  }
});

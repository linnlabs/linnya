import { setImmediate as nextTurn } from 'node:timers/promises';
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';

import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { ASSET_LEDGER_SCHEMAS } from 'src/domains/assets/features/asset-ledger/infrastructure/sqlite/schemas/assetLedger.schema';
import { MARKDOWN_DOCUMENT_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/document.schema';
import { DOCUMENT_COMMENT_SCHEMAS } from 'src/domains/comments/infrastructure/sqlite/commentSchema';
import { AUDIO_BLOCK_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/blocks/audio.schema';
import { BLOCK_HISTORY_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/blocks/block-history.schema';
import { IMAGE_BLOCK_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/blocks/image.schema';
import { PENDING_REVISION_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/blocks/pending-revision.schema';
import { MarkdownDocumentService, readMarkdownEditorDocument } from 'src/domains/markdown';
import { bindMarkdownDocumentReferences } from 'src/domains/markdown/features/document-references';
import { workspaceMarkdownSchemaLite } from '@linnya/markdown-document-core/workspace-schema';
import { countDocumentTextUnits } from '@linnya/markdown-document-core/document-text-units';

function setup(): {
  readonly db: Database.Database;
  readonly service: MarkdownDocumentService;
  readonly documentId: string;
} {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  for (const statement of [
    ...CORE_SCHEMAS,
    ...ASSET_LEDGER_SCHEMAS,
    ...MARKDOWN_DOCUMENT_SCHEMAS, ...DOCUMENT_COMMENT_SCHEMAS,
    ...AUDIO_BLOCK_SCHEMAS,
    ...IMAGE_BLOCK_SCHEMAS,
    ...BLOCK_HISTORY_SCHEMAS,
    ...PENDING_REVISION_SCHEMAS,
  ]) {
    db.exec(statement);
  }

  const documentId = 'doc-touch-updated-at';
  db.prepare(`
    INSERT INTO workspace_nodes (id, project_id, parent_id, type, name, icon, created_at, updated_at)
    VALUES (?, NULL, NULL, 'document', 'doc', NULL, ?, ?)
  `).run(documentId, 1, 1);

  return {
    db,
    service: new MarkdownDocumentService(db),
    documentId,
  };
}

function createDocWithImage(imageId: string, src: string): Record<string, unknown> {
  return {
    type: 'doc',
    content: [
      {
        type: 'rootBlock',
        attrs: { id: 'root-1' },
        content: [
          {
            type: 'imageBlock',
            attrs: {
              id: imageId,
              src,
              alt: '示例图',
              title: '标题',
              width: 320,
              height: 240,
              alignment: 'center',
              uploadedAt: 1234,
            },
          },
        ],
      },
    ],
  };
}

function createValidDocument(): Record<string, unknown> {
  return {
    type: 'doc',
    content: [{
      type: 'rootBlock',
      attrs: { id: 'root-valid' },
      content: [{
        type: 'baseBlock',
        attrs: { id: 'block-valid' },
        content: [],
      }],
    }],
  };
}

function readWorkspaceNodeUpdatedAt(db: Database.Database, id: string): number {
  const row = db.prepare('SELECT updated_at FROM workspace_nodes WHERE id = ?').get(id) as { updated_at: number } | undefined;
  if (!row) {
    throw new Error(`workspace node not found in test: ${id}`);
  }
  return row.updated_at;
}

describe('MarkdownDocumentService', () => {
  it('持久化边界拒绝缺失或重复的 root block identity', () => {
    const { service, documentId } = setup();

    expect(() => service.createDocument(documentId, {
      type: 'doc',
      content: [{
        type: 'rootBlock',
        attrs: {},
        content: [{ type: 'baseBlock', attrs: { id: 'block-missing-root-id' }, content: [] }],
      }],
    })).toThrow('missing its admitted block identity');
    expect(service.getLatestVersion(documentId)).toBeNull();

    expect(() => service.createDocument(documentId, {
      type: 'doc',
      content: [
        {
          type: 'rootBlock',
          attrs: { id: 'root-duplicate' },
          content: [{ type: 'baseBlock', attrs: { id: 'block-duplicate-a' }, content: [] }],
        },
        {
          type: 'rootBlock',
          attrs: { id: 'root-duplicate' },
          content: [{ type: 'baseBlock', attrs: { id: 'block-duplicate-b' }, content: [] }],
        },
      ],
    })).toThrow('repeats block identity root-duplicate');
    expect(service.getLatestVersion(documentId)).toBeNull();
  });

  it('保存正文新版本时同步刷新 workspace node 修改时间', () => {
    const { db, service, documentId } = setup();

    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(1000));
      service.saveNewVersion(documentId, JSON.stringify(createValidDocument()));

      expect(readWorkspaceNodeUpdatedAt(db, documentId)).toBe(1000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('持久化边界拒绝不属于 Markdown schema 的节点和属性', () => {
    const { service, documentId } = setup();

    expect(() => service.createDocument(documentId, JSON.stringify({
      type: 'doc',
      content: [{
        type: 'rootBlock',
        attrs: { id: 'root-invalid', unknown: true },
        content: [{ type: 'baseBlock', attrs: { id: 'block-invalid' }, content: [] }],
      }],
    }))).toThrow('未知属性 "unknown"');

    expect(() => service.createDocument(documentId, JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [] }],
    }))).toThrow('未知 node "paragraph"');
    expect(service.getLatestVersion(documentId)).toBeNull();
  });

  it('切回同版正文拿到独立快照，原地修改或破坏版本行后也会重新校验', async () => {
    const { db, service, documentId } = setup();
    const saved = service.saveNewVersion(documentId, JSON.stringify(createValidDocument()));
    const read = () => readMarkdownEditorDocument({ documentId, documentStore: new MarkdownDocumentService(db) });
    const first = await read();
    const second = await read();
    expect(second).toStrictEqual(first);
    expect(second.content).not.toBe(first.content);

    const update = db.prepare('UPDATE document_versions SET content_json = ? WHERE id = ?');
    const changed = saved.content_json.replace('root-valid', 'root-changed');
    update.run(changed, saved.id);
    expect((await read()).content).toMatchObject({ content: [{ attrs: { id: 'root-changed' } }] });

    // 省略默认属性的旧记录需要规范化，每次打开都应得到同一份完整结构。
    update.run(JSON.stringify(createValidDocument()), saved.id);
    const normalized = await read();
    expect(JSON.stringify(normalized.content)).toBe(saved.content_json);
    expect(await read()).toStrictEqual(normalized);
    update.run(changed.replace('"root-changed"', '"root-changed","unknown":true'), saved.id);
    await expect(read()).rejects.toMatchObject({ failure: 'invalid_format' });
    update.run('{', saved.id);
    await expect(read()).rejects.toMatchObject({ failure: 'unreadable' });

    update.run(saved.content_json, saved.id);
    expect(await read()).toStrictEqual(first);
    db.close();
  });

  it('长文后半缺省属性仍须补齐，重开不能把未规范的输入当成已校验正文', async () => {
    const { db, service, documentId } = setup();
    const content = Array.from({ length: 2051 }, (_, index) => ({
      type: 'rootBlock', attrs: { id: `root-${index}` },
      content: [{ type: 'baseBlock', attrs: { id: `block-${index}` },
        content: [{ type: 'text', text: `第 ${index} 段 📚 ]},"content":[` }] }],
    }));
    const saved = service.saveNewVersion(documentId, JSON.stringify({ type: 'doc', content }));
    const read = async () => JSON.stringify((await service.openEditorSnapshot(documentId)).content);
    expect(await read()).toBe(saved.content_json);
    const stripped = saved.content_json.replace('"id":"root-2048","annotations":[]', '"id":"root-2048"');
    expect(stripped === saved.content_json).toBe(false);
    const update = db.prepare('UPDATE document_versions SET content_json = ? WHERE id = ?');
    update.run(stripped, saved.id);
    expect(await read()).toBe(saved.content_json);
    expect(await read()).toBe(saved.content_json);
    for (const last of [
      '"id":"root-0","annotations":[]',
      '"id":"root-2050","annotations":[{}]',
      '"id":"root-2050","annotations":{"length":0}',
    ]) {
      update.run(stripped.replace('"id":"root-2050","annotations":[]', last), saved.id);
      await expect(read()).rejects.toMatchObject({ failure: 'invalid_format' });
    }
    db.close();
  });

  it('长文首开允许其他工作先完成，仍返回读取时的一整版，跨批重复身份及末尾损坏均拒绝', async () => {
    const { db, service, documentId } = setup();
    const roots = Array.from({ length: 2500 }, (_, index) => ({
      type: 'rootBlock', attrs: { id: `root-${index}` },
      content: [{ type: 'baseBlock', attrs: { id: `block-${index}` } }],
    }));
    const doc = { type: 'doc', marks: [{ type: 'bold' }], content: roots };
    const saved = service.saveNewVersion(documentId, JSON.stringify(doc));
    const read = () => readMarkdownEditorDocument({ documentId, documentStore: service });
    const order: string[] = [];
    const write = nextTurn().then(() => {
      expect(db.inTransaction).toBe(false);
      service.saveNewVersion(documentId, JSON.stringify(createValidDocument()));
      order.push('saved');
    });
    const first = await read();
    order.push('read');
    await write;
    expect(order).toEqual(['saved', 'read']);
    expect(first.versionNumber).toBe(1);
    expect(JSON.stringify(first.content)).toBe(saved.content_json);
    expect((await read()).versionNumber).toBe(2);

    const update = db.prepare('UPDATE document_versions SET content_json = ? WHERE node_id = ? AND version_number = 2');
    update.run(JSON.stringify(doc), documentId);
    expect(JSON.stringify((await read()).content)).toBe(saved.content_json);
    for (const tail of [roots[0], { ...roots[0], attrs: { id: 'root-last', unknown: true } }]) {
      update.run(JSON.stringify({ type: 'doc', content: [...roots, tail] }), documentId);
      await expect(read()).rejects.toMatchObject({ failure: 'invalid_format' });
    }
    db.close();
  });

  it('读回时同样严格校验：旧 rawMarkdownSource 占位正文按旧格式拒绝，读取不做转换', async () => {
    const { db, service, documentId } = setup();
    // 现行保存入口拒绝占位属性；早期遗留的版本行只能直接写入。
    db.prepare(`
      INSERT INTO document_versions (id, node_id, version_number, content_json, char_count, created_at)
      VALUES ('legacy-placeholder', ?, 1, ?, 0, 1)
    `).run(documentId, JSON.stringify({
      type: 'doc',
      content: [{
        type: 'rootBlock',
        attrs: { id: 'root-legacy01' },
        content: [{
          type: 'baseBlock',
          attrs: { id: 'block-legacy01', blockType: 'base', rawMarkdownSource: '# 标题' },
          content: [],
        }],
      }],
    }));

    expect(() => service.getDocument(documentId)).toThrow('未知属性 "rawMarkdownSource"');
    await expect(readMarkdownEditorDocument({ documentId, documentStore: service }))
      .rejects.toThrow('未知属性 "rawMarkdownSource"');
    expect(service.getLatestVersion(documentId)?.version_number).toBe(1);
  });

  it('保存 Tiptap v3 表格单元格的 align 属性', () => {
    const { service, documentId } = setup();

    const version = service.saveNewVersion(documentId, JSON.stringify({
      type: 'doc',
      content: [{
        type: 'rootBlock',
        attrs: { id: 'root-table' },
        content: [{
          type: 'table',
          attrs: { id: 'table-1', blockType: 'table', withHeaderRow: true },
          content: [{
            type: 'tableRow',
            content: [{
              type: 'tableHeader',
              attrs: { align: 'center' },
              content: [{
                type: 'tableCellContentBlock',
                attrs: { id: 'cell-1', blockType: 'tableCellContent' },
                content: [{ type: 'text', text: '标题' }],
              }],
            }],
          }],
        }],
      }],
    }));

    expect(JSON.parse(version.content_json)).toMatchObject({
      content: [{
        content: [{
          content: [{
            content: [{ attrs: { align: 'center' } }],
          }],
        }],
      }],
    });
  });

  it('保存版本时写入 schema 规范化后的 JSON', () => {
    const { service, documentId } = setup();

    const version = service.saveNewVersion(documentId, JSON.stringify(createValidDocument()));

    expect(JSON.parse(version.content_json)).toMatchObject({
      content: [{
        attrs: {
          id: 'root-valid',
          annotations: [],
          isDragging: false,
        },
        content: [{
          attrs: {
            id: 'block-valid',
            blockType: 'base',
            textAlign: 'left',
          },
        }],
      }],
    });
  });

  it('保存版本时按统一文本单位合同计算内容统计：数字算词、撇号按标点断开', () => {
    const { service, documentId } = setup();

    const version = service.saveNewVersion(documentId, JSON.stringify({
      type: 'doc',
      content: [
        {
          type: 'rootBlock',
          attrs: { id: 'root-count' },
          content: [{ type: 'baseBlock', content: [{ type: 'text', text: "你好 hello don't 123" }] }],
        },
      ],
    }));

    // 你好=2、hello=1、don/t=2（撇号不计数且断开单词）、123=1；不再只数汉字和英文单词。
    expect(version.char_count).toBe(6);
  });

  it('保存后的字数与前端 ProseMirror 节点按同一篇样例文档得到同一个数', () => {
    const { db, service, documentId } = setup();
    bindMarkdownDocumentReferences(db, {
      project: ({ content }) => ({ content, bindings: [], unprojectableReferenceIds: [] }),
      hydrate: ({ content }) => content,
      admit: ({ content }) => ({ content, bindings: [] }),
      assertBindings: () => {},
      replace: () => {},
    });
    // 与 packages/markdown-document-core/src/features/document-text-units/__tests__ 的样例一致。
    const sampleDocument = {
      type: 'doc',
      content: [
        {
          type: 'rootBlock',
          attrs: { id: 'root-heading' },
          content: [{
            type: 'headingBlock',
            attrs: { id: 'heading', blockType: 'heading', level: 1 },
            content: [
              { type: 'text', text: '周报' },
              { type: 'text', text: 'he', marks: [{ type: 'bold' }] },
              { type: 'text', text: 'llo' },
              { type: 'text', text: ' 123' },
            ],
          }],
        },
        {
          type: 'rootBlock',
          attrs: { id: 'root-body' },
          content: [{
            type: 'baseBlock',
            attrs: { id: 'body', blockType: 'base' },
            content: [
              { type: 'text', text: '本周汇报见下方演示稿。' },
              { type: 'documentReference', attrs: { documentId: 'demo-doc', referenceId: 'ref-1' } },
              { type: 'text', text: '另见' },
              {
                type: 'citationNode',
                attrs: {
                  citationId: 'citation-1',
                  sourceId: 'source-1',
                  sourceType: 'web',
                  title: '来源标题不计入',
                  snippet: '来源摘要也不计入',
                },
              },
              { type: 'inlineLatex', attrs: { id: 'inline-latex', latexSource: 'x^2+1' } },
              { type: 'columnReference', attrs: { refKey: 'status', label: '状态' } },
              { type: 'text', text: ' 共 2 项' },
            ],
          }],
        },
        { type: 'rootBlock', attrs: { id: 'root-alpha' }, content: [{ type: 'baseBlock', attrs: { id: 'alpha', blockType: 'base' }, content: [{ type: 'text', text: 'Alpha' }] }] },
        { type: 'rootBlock', attrs: { id: 'root-beta' }, content: [{ type: 'baseBlock', attrs: { id: 'beta', blockType: 'base' }, content: [{ type: 'text', text: 'Beta' }] }] },
        { type: 'rootBlock', attrs: { id: 'root-html' }, content: [{ type: 'htmlBlock', attrs: { id: 'html', blockType: 'html', source: '<p>你好 hello</p>' } }] },
        {
          type: 'rootBlock',
          attrs: { id: 'root-image' },
          content: [{
            type: 'imageBlock',
            attrs: {
              id: 'image-1',
              blockType: 'image',
              src: 'https://example.com/should-not-count.png',
              alt: 'alt words ignored',
              title: 'title ignored',
              caption: '图注 caption',
            },
          }],
        },
        { type: 'rootBlock', attrs: { id: 'root-latex' }, content: [{ type: 'latexBlock', attrs: { id: 'block-latex', blockType: 'latex', latexSource: '\\frac{a}{b} = c' } }] },
        {
          type: 'rootBlock',
          attrs: { id: 'root-chart' },
          content: [{
            type: 'chartBlock',
            attrs: {
              id: 'chart',
              blockType: 'chart',
              spec: { chartType: 'bar', title: '营收图', categories: ['甲', '乙'], series: [{ name: '收入', values: [1, 2] }] },
            },
          }],
        },
        { type: 'rootBlock', attrs: { id: 'root-bibliography' }, content: [{ type: 'bibliographyBlock', attrs: { id: 'bibliography', blockType: 'bibliography', styleId: 'numeric' } }] },
        {
          type: 'rootBlock',
          attrs: { id: 'root-table' },
          content: [{
            type: 'table',
            attrs: { id: 'table', blockType: 'table' },
            content: [{
              type: 'tableRow',
              content: [
                {
                  type: 'tableHeader',
                  content: [{
                    type: 'tableCellContentBlock',
                    attrs: { id: 'cell-header', blockType: 'tableCellContent' },
                    content: [
                      { type: 'text', text: '表头' },
                      { type: 'columnReference', attrs: { refKey: 'status', label: '状态' } },
                    ],
                  }],
                },
                {
                  type: 'tableCell',
                  content: [{
                    type: 'tableCellContentBlock',
                    attrs: { id: 'cell-body', blockType: 'tableCellContent' },
                    content: [{ type: 'text', text: '单元格 1' }],
                  }],
                },
              ],
            }],
          }],
        },
      ],
    };

    const version = service.saveNewVersion(documentId, JSON.stringify(sampleDocument));
    const frontendCount = countDocumentTextUnits(workspaceMarkdownSchemaLite.nodeFromJSON(sampleDocument));

    expect(version.char_count).toBe(35);
    expect(frontendCount).toBe(version.char_count);
  });

  it('保存文档时把 imageBlock 投影到 image_blocks，并在删除图片后清理孤儿', () => {
    const { db, service, documentId } = setup();

    service.updateDocument(documentId, createDocWithImage('image-1', 'media://load/doc-image/aW1hZ2UtMS5wbmc'));

    const imageRow = db.prepare('SELECT * FROM image_blocks WHERE id = ?').get('image-1') as {
      document_node_id: string;
      src: string;
      asset_id: string | null;
      alt: string | null;
      width: number | null;
      height: number | null;
    } | undefined;

    expect(imageRow).toMatchObject({
      document_node_id: documentId,
      src: 'media://load/doc-image/aW1hZ2UtMS5wbmc',
      asset_id: null,
      alt: '示例图',
      width: 320,
      height: 240,
    });

    service.updateDocument(documentId, {
      type: 'doc',
      content: [
        {
          type: 'rootBlock',
          attrs: { id: 'root-1' },
          content: [{ type: 'baseBlock', content: [] }],
        },
      ],
    });

    const remaining = db.prepare('SELECT COUNT(*) as count FROM image_blocks WHERE document_node_id = ?')
      .get(documentId) as { count: number };
    expect(remaining.count).toBe(0);
  });

  it('文档随项目删除后，读取和保存都抛出稳定的文档不存在错误码', async () => {
    const { db, service, documentId } = setup();
    service.saveNewVersion(documentId, JSON.stringify(createValidDocument()));
    // 模拟项目级联删除：workspace_nodes 与 document_versions 同时消失。
    db.prepare('DELETE FROM workspace_nodes WHERE id = ?').run(documentId);

    const attempts: Array<() => unknown> = [
      () => service.getDocument(documentId),
      () => service.getEditorSnapshot(documentId),
      () => service.saveEditorDocument(documentId, createValidDocument()),
      () => service.saveEditorRootEdit({
        documentId,
        expectedVersionNumber: 1,
        edits: [{ rootIndex: 0, before: {}, after: {} }],
      }, () => undefined),
    ];
    for (const attempt of attempts) {
      let failure: unknown;
      try {
        await attempt();
      } catch (error) {
        failure = error;
      }
      expect(failure).toMatchObject({
        name: 'MarkdownDocumentNotFoundError',
        code: 'DOCUMENT_NOT_FOUND',
        documentId,
      });
    }
    db.close();
  });

  it('updateDocument 参与外层事务，后续写操作失败时会回滚正文版本', () => {
    const { db, service, documentId } = setup();

    service.updateDocument(documentId, {
      type: 'doc',
      content: [{
        type: 'rootBlock',
        attrs: { id: 'root-1' },
        content: [{ type: 'baseBlock', attrs: { id: 'block-rollback' }, content: [] }],
      }],
    });
    const before = service.getLatestVersion(documentId);

    expect(() => {
      service.runInTransaction(() => {
        service.updateDocument(documentId, createDocWithImage('image-rollback', 'media://load/doc-image/cm9sbGJhY2sucG5n'));
        throw new Error('force rollback');
      });
    }).toThrow();

    const after = service.getLatestVersion(documentId);
    expect(after?.id).toBe(before?.id);
    const imageRows = db.prepare('SELECT COUNT(*) as count FROM image_blocks WHERE id = ?')
      .get('image-rollback') as { count: number };
    expect(imageRows.count).toBe(0);
  });
});

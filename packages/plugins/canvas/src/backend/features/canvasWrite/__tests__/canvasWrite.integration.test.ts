import Database from 'better-sqlite3';
import { adaptPluginMigrationDatabase } from 'src/features/plugins/infrastructure/sqlite/plugin-migration.runner';
import { expect, it } from 'vitest';
import { JsonValueSchema } from '@app/schemas';
import { parseMarkdownDocument } from '@linnya/markdown-document-core';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { DOCUMENT_REFERENCE_SCHEMAS } from 'src/domains/document-references';
import { createDocumentReferenceMarkdownRuntime } from '@plugin/backend/documentReferences';
import {
  CanvasTextDocumentSchema,
  CanvasSnapshotSchema,
  createCanvasPlainTextDocument,
  type CanvasContentNode,
  type CanvasSnapshot,
  type CanvasTextDocument,
} from '../../../../shared';
import { CanvasCliBatchSchema } from '../../../../shared/cli/definitions/canvasCli';
import { canvasPluginMigrations } from '../../../persistence/migrations';
import { initializeCanvasDocument, readCanvasSnapshot, commitCanvasOperations } from '../../canvasCommit';
import { projectCanvasCardBody } from '../../canvasProjection';
import {
  normalizeCanvasInlineImages,
  prepareCanvasWrite,
  retainCanvasTableCellStructure,
  type CanvasWritePorts,
} from '../index';

const projectionContext = (documentPaths = new Map<string, string>()) => ({
  name: '',
  documentPaths,
  documentTitles: new Map<string, string>(),
  tags: new Map<string, { id: string; name: string }>(),
});

it('measures a 300-card batch once and places against the final transaction state without overlaps', async () => {
  const db = new Database(':memory:'); db.exec('CREATE TABLE workspace_nodes(id TEXT PRIMARY KEY)');
  for (const migration of canvasPluginMigrations) migration.up(adaptPluginMigrationDatabase(db));
  db.prepare('INSERT INTO workspace_nodes VALUES (?)').run('canvas'); initializeCanvasDocument(db, 'canvas');
  let calls = 0;
  const ports: CanvasWritePorts = {
    parseText: async text => CanvasTextDocumentSchema.parse(parseMarkdownDocument(text)),
    resolveDocument: async () => { throw new Error('not a document task'); }, prepareImage: async () => { throw new Error('not an image task'); },
    resolveTags: () => [],
    measure: async cards => { calls++; return cards.map(card => ({ ref: card.ref, height: 110 })); },
  };
  const operations = CanvasCliBatchSchema.parse(Array.from({ length: 300 }, (_, index) => ({ op: 'add', text: `## 发现 ${index}\n正文`, ref: `$n${index}` })));
  const prepared = await prepareCanvasWrite({ snapshot: readCanvasSnapshot(db, 'canvas'), operations, dryRun: false, signal: new AbortController().signal }, ports);
  const actor = { viewId: 'agent', source: { kind: 'agent' as const, conversationId: 'chat', runId: 'run' } };
  // 准备之后另一来源先占位；新卡必须在事务中避开它，不使用准备阶段的陈旧坐标。
  commitCanvasOperations({ database: db, actor: { ...actor, source: { ...actor.source, kind: 'user' } }, now: 1,
    request: { documentId: 'canvas', requestId: 'user', operations: [{ op: 'addText', width: 500, height: 300, content: createCanvasPlainTextDocument('先占位') }] } });
  commitCanvasOperations({ database: db, actor, now: 2, request: { documentId: 'canvas', requestId: 'batch', operations: prepared.operations } });
  const cards = readCanvasSnapshot(db, 'canvas').elements.filter(element => element.type !== 'edge');
  expect(calls).toBe(1); expect(cards).toHaveLength(301);
  for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) {
    const a = cards[i], b = cards[j]; expect(a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y).toBe(false);
  }
  db.close();
});
it('preserves fixed text height while updating Markdown and reports an indexed wrong-type edit', async () => {
  const { CanvasSnapshotSchema } = await import('../../../../shared');
  const snapshot = CanvasSnapshotSchema.parse({ schemaVersion: 1, documentId: 'canvas', sequence: 1, elements: [{
    id: 'c1', type: 'text', schemaVersion: 1, revision: 1, order: 'a0', locked: false, color: 'white', createdBy: { kind: 'user', conversationId: null, runId: null }, updatedBy: { kind: 'user', conversationId: null, runId: null },
    createdAt: 1, updatedAt: 1, x: 0, y: 0, width: 240, height: 200, parentId: null, data: { contentVersion: 1, heightMode: 'fixed', content: createCanvasPlainTextDocument('原文') },
  }] });
  let measured = false;
  const ports: CanvasWritePorts = { parseText: async text => CanvasTextDocumentSchema.parse(parseMarkdownDocument(text)),
    resolveDocument: async () => '', prepareImage: async () => ({ assetId: '', displayWidth: 1, displayHeight: 1 }),
    resolveTags: () => [], measure: async () => { measured = true; return []; } };
  const input = { snapshot, dryRun: false, signal: new AbortController().signal };
  const result = await prepareCanvasWrite({ ...input, operations: CanvasCliBatchSchema.parse([{ op: 'update', id: 'c1', revision: 1, append: '追加' }]) }, ports);
  expect(measured).toBe(false); expect(result.operations[0]).toMatchObject({ op: 'update', patch: { data: { heightMode: 'fixed' } } });
  await expect(prepareCanvasWrite({ ...input, operations: CanvasCliBatchSchema.parse([{ op: 'update', id: 'c1', revision: 1, caption: '错误字段' }]) }, ports)).rejects.toMatchObject({ code: 'wrong_element_type', operation: 0 });
});
it('CLI预检与正式图片写入使用同一转正宽高，不按编码宽高测框', async () => {
  const dryRuns: boolean[] = [];
  const ports: CanvasWritePorts = { parseText: async () => createCanvasPlainTextDocument(''), resolveDocument: async () => '',
    prepareImage: async (_file, dryRun) => { dryRuns.push(dryRun); return { assetId: 'portrait', width: 120, height: 80, displayWidth: 80, displayHeight: 120 }; },
    resolveTags: () => [], measure: async () => { throw new Error('图片不走正文测高'); } };
  const snapshot = CanvasSnapshotSchema.parse({ schemaVersion: 1, documentId: 'canvas', sequence: 0, elements: [] });
  for (const dryRun of [true, false]) {
    const result = await prepareCanvasWrite({ snapshot, dryRun, signal: new AbortController().signal,
      operations: CanvasCliBatchSchema.parse([{ op: 'add', type: 'image', file: 'portrait.jpg', width: 240 }]) }, ports);
    expect(result.operations).toMatchObject([{ op: 'addImage', width: 240, height: 360, data: { assetId: 'portrait' } }]);
  }
  expect(dryRuns).toEqual([true, false]);
});

it('CLI原位改线保留身份和端点，样式后写生效但不覆盖用户新标签；省略样式不注入创建默认值', async () => {
  const db = new Database(':memory:');
  try {
    db.exec('CREATE TABLE workspace_nodes(id TEXT PRIMARY KEY)');
    for (const migration of canvasPluginMigrations) migration.up(adaptPluginMigrationDatabase(db));
    db.prepare('INSERT INTO workspace_nodes VALUES (?)').run('canvas'); initializeCanvasDocument(db, 'canvas');
    const user = { viewId: 'user', source: { kind: 'user', conversationId: null, runId: null } } as const;
    const agent = { viewId: 'agent', source: { kind: 'agent', conversationId: 'chat', runId: 'run' } } as const;
    commitCanvasOperations({ database: db, actor: user, now: 1, request: { documentId: 'canvas', requestId: 'seed', operations: [
      { op: 'addText', ref: '$a', width: 240, height: 120, content: createCanvasPlainTextDocument('起点') },
      { op: 'addText', ref: '$b', width: 240, height: 120, content: createCanvasPlainTextDocument('终点') },
      { op: 'connect', from: '$a', to: '$b', label: '初始标签', direction: 'forward', lineStyle: 'curve', linePattern: 'solid' },
    ] } });
    const before = readCanvasSnapshot(db, 'canvas'), edge = before.elements.find(element => element.type === 'edge');
    if (!edge) throw new Error('Missing seeded edge');
    const ports: CanvasWritePorts = {
      parseText: async () => { throw new Error('改线不解析正文'); }, resolveDocument: async () => { throw new Error('改线不解析文档'); },
      prepareImage: async () => { throw new Error('改线不准入图片'); },
      resolveTags: () => [], measure: async () => { throw new Error('改线不重新测高'); },
    };
    const prepared = await prepareCanvasWrite({ snapshot: before, dryRun: false, signal: new AbortController().signal,
      operations: CanvasCliBatchSchema.parse([{ op: 'update', id: edge.id, revision: edge.revision,
        label: '旧代理标签', direction: 'both', lineStyle: 'straight', linePattern: 'dashed' }]) }, ports);
    // 准备与提交之间用户只改标签；复用共同提交的字段规则，不另造CLI冲突策略。
    commitCanvasOperations({ database: db, actor: user, now: 2, request: { documentId: 'canvas', requestId: 'user-label',
      operations: [{ op: 'update', id: edge.id, baseRevision: edge.revision, patch: { label: '用户新标签' } }] } });
    const result = commitCanvasOperations({ database: db, actor: agent, now: 3,
      request: { documentId: 'canvas', requestId: 'edge-style', operations: prepared.operations } });
    expect(result.results[0]?.fieldResults?.filter(field => field.status === 'skipped'))
      .toEqual([{ field: 'label', status: 'skipped', reason: 'stale_field' }]);
    const styled = readCanvasSnapshot(db, 'canvas'), same = styled.elements.find(element => element.type === 'edge');
    if (!same) throw new Error('Missing updated edge');
    expect(same).toMatchObject({ id: edge.id, from: edge.from, to: edge.to, label: '用户新标签', direction: 'both', lineStyle: 'straight', linePattern: 'dashed' });
    const labelOnly = await prepareCanvasWrite({ snapshot: styled, dryRun: false, signal: new AbortController().signal,
      operations: CanvasCliBatchSchema.parse([{ op: 'update', id: same.id, revision: same.revision, label: '核对标签' }]) }, ports);
    commitCanvasOperations({ database: db, actor: agent, now: 4,
      request: { documentId: 'canvas', requestId: 'label-only', operations: labelOnly.operations } });
    const latest = readCanvasSnapshot(db, 'canvas');
    expect(latest.elements.filter(element => element.type === 'edge')).toMatchObject([
      { id: edge.id, from: edge.from, to: edge.to, label: '核对标签', direction: 'both', lineStyle: 'straight', linePattern: 'dashed' },
    ]);
    const card = latest.elements.find(element => element.type === 'text');
    if (!card) throw new Error('Missing seeded text card');
    await expect(prepareCanvasWrite({ snapshot: latest, dryRun: false, signal: new AbortController().signal,
      operations: CanvasCliBatchSchema.parse([
        { op: 'update', id: edge.id, revision: same.revision, label: '不能半写入' },
        { op: 'update', id: card.id, revision: card.revision, linePattern: 'solid' },
      ]) }, ports)).rejects.toMatchObject({ code: 'wrong_element_type', operation: 1 });
    expect(readCanvasSnapshot(db, 'canvas')).toEqual(latest);
  } finally { db.close(); }
});

it('含表格单元格图片的文字卡经投影写出、读回与再次提交保持内容与受管图片一致', async () => {
  const db = new Database(':memory:');
  try {
    db.exec('CREATE TABLE workspace_nodes(id TEXT PRIMARY KEY)');
    for (const migration of canvasPluginMigrations) migration.up(adaptPluginMigrationDatabase(db));
    db.prepare('INSERT INTO workspace_nodes VALUES (?)').run('canvas');
    initializeCanvasDocument(db, 'canvas');

    const preparedAssets = new Map<string, string>([
      ['conversation:/diagram.png', 'asset-diagram'],
      ['asset:asset-diagram', 'asset-diagram'],
    ]);
    const ports: CanvasWritePorts = {
      parseText: async text =>
        normalizeCanvasInlineImages(CanvasTextDocumentSchema.parse(parseMarkdownDocument(text)), async source => {
          const assetId = preparedAssets.get(source);
          if (!assetId) throw new Error(`unexpected image source: ${source}`);
          return { assetId };
        }),
      resolveDocument: async () => { throw new Error('unused'); },
      prepareImage: async () => { throw new Error('unused'); },
      resolveTags: () => [],
      measure: async cards => cards.map(card => ({ ref: card.ref, height: 160 })),
    };

    const actor = { viewId: 'agent', source: { kind: 'agent' as const, conversationId: 'chat', runId: 'run' } };
    const created = await prepareCanvasWrite(
      {
        snapshot: readCanvasSnapshot(db, 'canvas'),
        dryRun: false,
        signal: new AbortController().signal,
        operations: CanvasCliBatchSchema.parse([{
          op: 'add',
          type: 'text',
          text: '| 图示 | 备注 |\n| --- | --- |\n| 单元格1<br>![图 A \\| B](conversation:/diagram.png "说明 \\| 1") | 第一行<br>第二行 |',
        }]),
      },
      ports,
    );
    commitCanvasOperations({
      database: db,
      actor,
      now: 1,
      request: { documentId: 'canvas', requestId: 'add-table-image', operations: created.operations },
    });

    const firstSnapshot = readCanvasSnapshot(db, 'canvas');
    expect(firstSnapshot.integrity).toBeUndefined();
    const firstCard = firstSnapshot.elements[0];
    expect(firstCard?.type).toBe('text');
    if (!firstCard || firstCard.type !== 'text') throw new Error('expected text card');

    const exportedFirst = projectCanvasCardBody(firstCard, projectionContext());
    expect(exportedFirst).toContain('单元格1<br>![图 A \\| B](asset:asset-diagram "说明 \\| 1")');
    expect(exportedFirst).toContain('第一行<br>第二行');

    const roundTripped = await prepareCanvasWrite(
      {
        snapshot: firstSnapshot,
        dryRun: false,
        signal: new AbortController().signal,
        operations: CanvasCliBatchSchema.parse([{
          op: 'update',
          id: firstCard.id,
          revision: firstCard.revision,
          text: exportedFirst,
        }]),
      },
      ports,
    );
    commitCanvasOperations({
      database: db,
      actor,
      now: 2,
      request: { documentId: 'canvas', requestId: 'roundtrip-table-image', operations: roundTripped.operations },
    });

    const secondSnapshot = readCanvasSnapshot(db, 'canvas');
    expect(secondSnapshot.integrity).toBeUndefined();
    const secondCard = secondSnapshot.elements[0];
    expect(secondCard?.type).toBe('text');
    if (!secondCard || secondCard.type !== 'text') throw new Error('expected text card');
    expect(secondCard.data.content).toEqual(firstCard.data.content);
    expect(projectCanvasCardBody(secondCard, projectionContext())).toBe(exportedFirst);
  } finally {
    db.close();
  }
});

function snapshotForTextDocument(content: CanvasTextDocument) {
  const snapshot = CanvasSnapshotSchema.parse({
    schemaVersion: 1,
    documentId: 'canvas',
    sequence: 1,
    elements: [{
      id: 'c1',
      type: 'text',
      schemaVersion: 1,
      revision: 1,
      order: 'a0',
      locked: false,
      color: 'white',
      createdBy: { kind: 'user', conversationId: null, runId: null },
      updatedBy: { kind: 'user', conversationId: null, runId: null },
      createdAt: 1,
      updatedAt: 1,
      x: 0,
      y: 0,
      width: 520,
      height: 240,
      parentId: null,
      data: { contentVersion: 1, heightMode: 'fixed', content },
    }],
  });
  const card = snapshot.elements[0];
  if (!card || card.type !== 'text') throw new Error('expected text card');
  return { snapshot, card };
}

function markdownWritePorts(
  parseText: CanvasWritePorts['parseText'] = async text =>
    CanvasTextDocumentSchema.parse(parseMarkdownDocument(text))
): CanvasWritePorts {
  return {
    parseText,
    resolveDocument: async () => {
      throw new Error('unused');
    },
    prepareImage: async () => {
      throw new Error('unused');
    },
    resolveTags: () => [],
    measure: async () => {
      throw new Error('unused');
    },
  };
}

async function replaceTextContent(
  snapshot: CanvasSnapshot,
  cardId: string,
  revision: number,
  text: string,
  ports: CanvasWritePorts
): Promise<CanvasTextDocument> {
  const prepared = await prepareCanvasWrite(
    {
      snapshot,
      dryRun: false,
      signal: new AbortController().signal,
      operations: CanvasCliBatchSchema.parse([{ op: 'update', id: cardId, revision, text }]),
    },
    ports
  );
  const command = prepared.operations[0];
  if (!command || command.op !== 'update') throw new Error('expected update command');
  const data = command.patch.data;
  if (!data || !('content' in data)) throw new Error('expected text content patch');
  return CanvasTextDocumentSchema.parse(data.content);
}

function readFirstTable(document: CanvasTextDocument): CanvasContentNode {
  const table = document.content.find(node => node.type === 'table');
  if (!table) throw new Error('expected table');
  return table;
}

function readRowCells(table: CanvasContentNode, rowIndex: number): CanvasContentNode[] {
  const row = table.content?.[rowIndex];
  if (!row || row.type !== 'tableRow' || !row.content) throw new Error('expected table row');
  return row.content;
}

function readCellContent(cell: CanvasContentNode | undefined): CanvasContentNode[] {
  if (!cell?.content) throw new Error('expected cell content');
  return cell.content;
}

function paragraph(text: string): CanvasContentNode {
  return { type: 'paragraph', content: [{ type: 'text', text }] };
}

function complexTableDocument(): CanvasTextDocument {
  return CanvasTextDocumentSchema.parse({
    type: 'doc',
    content: [{
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: ['列表', '代码', '公式', '普通'].map(text => ({
            type: 'tableHeader',
            content: [paragraph(text)],
          })),
        },
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableCell',
              content: [{
                type: 'bulletList',
                content: [
                  { type: 'listItem', content: [paragraph('列表一')] },
                  { type: 'listItem', content: [paragraph('列表二')] },
                ],
              }],
            },
            {
              type: 'tableCell',
              content: [{
                type: 'codeBlock',
                attrs: { language: 'ts' },
                content: [{ type: 'text', text: 'const a = 1;\nconst b = 2;' }],
              }],
            },
            {
              type: 'tableCell',
              content: [{ type: 'blockMath', attrs: { latex: '\\frac{a}{b}' } }],
            },
            {
              type: 'tableCell',
              content: [paragraph('普通旧字')],
            },
          ],
        },
      ],
    }],
  });
}

it('整篇替换文字卡时保住旧表格里列表、代码块和公式块的单元格内容', async () => {
  const { snapshot, card } = snapshotForTextDocument(complexTableDocument());
  const oldCells = readRowCells(readFirstTable(card.data.content), 1);
  const oldComplexContents = oldCells.slice(0, 3).map(cell => readCellContent(cell));
  const markdown = projectCanvasCardBody(card, projectionContext());
  expect(markdown).toContain('普通旧字');

  const next = await replaceTextContent(
    snapshot,
    card.id,
    card.revision,
    markdown.replace('普通旧字', '普通新字'),
    markdownWritePorts()
  );
  const nextCells = readRowCells(readFirstTable(next), 1);
  for (const [index, oldContent] of oldComplexContents.entries()) {
    expect(nextCells[index]?.content).toEqual(oldContent);
  }
  expect(nextCells[3]?.content).toEqual([paragraph('普通新字')]);
});

it('表格前插入段落并在表格里加行后仍保住原复杂格', async () => {
  const { snapshot, card } = snapshotForTextDocument(complexTableDocument());
  const oldCells = readRowCells(readFirstTable(card.data.content), 1);
  const oldComplexContents = oldCells.slice(0, 3).map(cell => readCellContent(cell));
  const markdown = projectCanvasCardBody(card, projectionContext());
  const updatedMarkdown = `表格前新增一段\n\n${markdown}\n| 新增甲 | 新增乙 | 新增丙 | 新增丁 |`;

  const next = await replaceTextContent(
    snapshot,
    card.id,
    card.revision,
    updatedMarkdown,
    markdownWritePorts()
  );
  expect(next.content[0]).toMatchObject({ type: 'paragraph' });
  const nextTable = readFirstTable(next);
  const nextCells = readRowCells(nextTable, 1);
  for (const [index, oldContent] of oldComplexContents.entries()) {
    expect(nextCells[index]?.content).toEqual(oldContent);
  }
  expect(nextTable.content).toHaveLength(3);
  expect(JSON.stringify(readRowCells(nextTable, 2))).toContain('新增甲');
});

it('Agent 改了列表格里的字时该格用新文字，其他复杂格仍保住', async () => {
  const { snapshot, card } = snapshotForTextDocument(complexTableDocument());
  const oldCells = readRowCells(readFirstTable(card.data.content), 1);
  const markdown = projectCanvasCardBody(card, projectionContext());

  const next = await replaceTextContent(
    snapshot,
    card.id,
    card.revision,
    markdown.replace('列表一', '列表已改'),
    markdownWritePorts()
  );
  const nextCells = readRowCells(readFirstTable(next), 1);
  expect(JSON.stringify(nextCells[0]?.content)).toContain('列表已改');
  expect(nextCells[0]?.content?.some(block => block.type === 'bulletList')).toBe(false);
  expect(nextCells[1]?.content).toEqual(oldCells[1]?.content);
  expect(nextCells[2]?.content).toEqual(oldCells[2]?.content);
});

it('复杂格里含文档引用时按文档和块身份匹配，不因引用编号不同而丢失原结构', async () => {
  const database = new Database(':memory:');
  const references = createDocumentReferenceMarkdownRuntime(database);
  try {
    for (const ddl of [...CORE_SCHEMAS, ...DOCUMENT_REFERENCE_SCHEMAS]) database.exec(ddl);
    database.prepare('INSERT INTO projects(id,name,created_at,updated_at) VALUES (?,?,1,1)').run('project', 'Project');
    const insert = database.prepare(
      'INSERT INTO workspace_nodes(id,project_id,name,type,created_at,updated_at) VALUES (?,?,?,?,1,1)'
    );
    insert.run('canvas', 'project', 'Canvas', 'canvas');
    insert.run('target', 'project', 'Target.md', 'document');

    const oldContent = CanvasTextDocumentSchema.parse({
      type: 'doc',
      content: [{
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: ['引用', '普通'].map(text => ({
              type: 'tableHeader',
              content: [paragraph(text)],
            })),
          },
          {
            type: 'tableRow',
            content: [
              {
                type: 'tableCell',
                content: [{
                  type: 'bulletList',
                  content: [{
                    type: 'listItem',
                    content: [{
                      type: 'paragraph',
                      content: [
                        { type: 'text', text: '见 ' },
                        {
                          type: 'documentReference',
                          attrs: { documentId: 'target', referenceId: 'ref-old' },
                        },
                      ],
                    }],
                  }],
                }],
              },
              { type: 'tableCell', content: [paragraph('普通旧字')] },
            ],
          },
        ],
      }],
    });
    const { snapshot, card } = snapshotForTextDocument(oldContent);
    const oldComplexContent = readCellContent(readRowCells(readFirstTable(oldContent), 1)[0]);
    const markdown = projectCanvasCardBody(
      card,
      projectionContext(new Map([['target', 'workspace:/Target.md']]))
    );
    expect(markdown).toContain('workspace:/Target.md');

    let admittedReferenceId = '';
    const ports = markdownWritePorts(async text => {
      const parsed = CanvasTextDocumentSchema.parse(parseMarkdownDocument(text));
      const admitted = references.admit({
        readerId: 'test',
        sourceDocumentId: 'canvas',
        sourceKey: 'replace',
        content: JsonValueSchema.parse(parsed),
      });
      admittedReferenceId = admitted.references[0]?.referenceId ?? '';
      return CanvasTextDocumentSchema.parse(admitted.content);
    });
    const next = await replaceTextContent(
      snapshot,
      card.id,
      card.revision,
      markdown.replace('普通旧字', '普通新字'),
      ports
    );
    expect(admittedReferenceId).not.toBe('');
    expect(admittedReferenceId).not.toBe('ref-old');
    const nextCells = readRowCells(readFirstTable(next), 1);
    // 列表结构是旧的，引用编号是本次接纳分配的。
    expect(JSON.stringify(nextCells[0]?.content)).toBe(
      JSON.stringify(oldComplexContent).replace('ref-old', admittedReferenceId)
    );
    expect(nextCells[1]?.content).toEqual([paragraph('普通新字')]);
  } finally {
    references.dispose();
    database.close();
  }
});

it('没有复杂格的表格整篇替换仍完全采用解析后的新正文', async () => {
  const oldContent = CanvasTextDocumentSchema.parse({
    type: 'doc',
    content: [{
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: ['列一', '列二'].map(text => ({
            type: 'tableHeader',
            content: [paragraph(text)],
          })),
        },
        {
          type: 'tableRow',
          content: [
            { type: 'tableCell', content: [paragraph('普通旧字')] },
            { type: 'tableCell', content: [paragraph('保持不变')] },
          ],
        },
      ],
    }],
  });
  const { snapshot, card } = snapshotForTextDocument(oldContent);
  const markdown = projectCanvasCardBody(card, projectionContext());
  const updatedMarkdown = markdown.replace('普通旧字', '普通新字');
  const parsedNext = CanvasTextDocumentSchema.parse(parseMarkdownDocument(updatedMarkdown));
  expect(retainCanvasTableCellStructure(card.data.content, parsedNext)).toBe(parsedNext);

  const next = await replaceTextContent(
    snapshot,
    card.id,
    card.revision,
    updatedMarkdown,
    markdownWritePorts()
  );
  expect(next).toEqual(parsedNext);
});

it('空标题格写成 Markdown 后与空格子相同，Agent 新加的空格子不会变成空标题', async () => {
  const oldContent = CanvasTextDocumentSchema.parse({
    type: 'doc',
    content: [{
      type: 'table',
      content: [
        { type: 'tableRow', content: [{ type: 'tableHeader', content: [paragraph('列')] }] },
        {
          type: 'tableRow',
          content: [{ type: 'tableCell', content: [{ type: 'heading', attrs: { level: 2 } }] }],
        },
      ],
    }],
  });
  const { snapshot, card } = snapshotForTextDocument(oldContent);
  const next = await replaceTextContent(
    snapshot,
    card.id,
    card.revision,
    '| 列 |\n| --- |\n|  |\n|  |',
    markdownWritePorts()
  );
  expect(JSON.stringify(next)).not.toContain('heading');
});

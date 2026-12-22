import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MarkdownAnnotationsSchema } from '@app/schemas';
import { createMarkdownDocumentStore } from 'src/app-hosts/linnya/application/markdown-image-assets';
import { MarkdownDocumentService } from 'src/domains/markdown';
import { createProjectLifecycle } from 'src/domains/projects';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { generateRefId } from 'src/shared/utils/refIdGenerator';
import type { ToolContext } from 'src/tools/types';
import { MarkdownCreateAnnotationsTool } from 'src/domains/markdown/tools';

const block = (id: string, content: unknown) => ({
  type: 'rootBlock',
  attrs: { id },
  content: [content],
});
const paragraph = (id: string, text: string) => block(id, {
  type: 'baseBlock',
  attrs: { id: `${id}-inner` },
  content: [{ type: 'text', text }],
});
const doc = (...content: readonly unknown[]) => ({ type: 'doc', content });

const ToolResultSchema = z.object({
  data: z.object({
    documentId: z.string(),
    results: z.array(z.object({
      ref: z.string(),
      status: z.enum(['created', 'skipped']),
      annotationId: z.string().optional(),
      quoteMatched: z.boolean().optional(),
    })),
    createdCount: z.number(),
    skippedCount: z.number(),
  }),
  observation: z.string(),
});

interface ReviewContextFields {
  readonly document_id: string;
  readonly expected_document_version: number;
  readonly review_run_id: string;
  readonly agent_id: string;
  readonly agent_name: string;
  readonly chunk_index: number;
  readonly total_chunks: number;
}

let database: DatabaseService;
let documentId: string;
let store: MarkdownDocumentService;

function contextFor(fields: ReviewContextFields): ToolContext & ReviewContextFields {
  return { databaseService: database, ...fields };
}

function reviewContext(version: number): ReviewContextFields {
  return {
    document_id: documentId,
    expected_document_version: version,
    review_run_id: 'review-1',
    agent_id: 'logicCheck',
    agent_name: '逻辑检查',
    chunk_index: 0,
    total_chunks: 1,
  };
}

beforeEach(() => {
  database = new DatabaseService(':memory:');
  database.initialize();
  const db = database.getDb();
  const projectId = createProjectLifecycle(db).create({ name: '项目' });
  documentId = new WorkspaceService(db).createDocument(projectId, '方案.md', null, 'document');
  store = createMarkdownDocumentStore(db);
  store.createDocument(documentId, doc(
    paragraph('p1', '先做访谈，再写方案。'),
    paragraph('p2', '预算待定，周期三个月。'),
  ));
});

afterEach(async () => {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  database.close();
});

describe('markdown_create_annotations', () => {
  it('一次写多条：同一段按 quote 区分，抄错的改为整段，不存在的编号跳过，只多一个版本', async () => {
    const p1Ref = generateRefId('p1');
    const p2Ref = generateRefId('p2');
    const output = await new MarkdownCreateAnnotationsTool().run({
      comments: [
        { ref: p1Ref, quote: '再写方案', comment: '补一下依据' },
        { ref: p1Ref, quote: '不存在的原文', comment: '这里也没写清' },
        { ref: p2Ref, comment: '整段再看看' },
        { ref: '#zzzzzz', comment: '找不到的块' },
      ],
    }, contextFor(reviewContext(1)));
    const result = ToolResultSchema.parse(JSON.parse(output));

    expect(result.data).toMatchObject({
      documentId,
      createdCount: 3,
      skippedCount: 1,
    });
    expect(result.data.results).toMatchObject([
      { ref: p1Ref, status: 'created', quoteMatched: true },
      { ref: p1Ref, status: 'created', quoteMatched: false },
      { ref: p2Ref, status: 'created' },
      { ref: '#zzzzzz', status: 'skipped' },
    ]);
    expect(result.data.results[0]?.annotationId).toEqual(expect.any(String));
    expect(result.data.results[1]?.annotationId).toEqual(expect.any(String));
    expect(result.data.results[2]?.annotationId).toEqual(expect.any(String));
    expect(result.data.results[3]?.annotationId).toBeUndefined();
    expect(result.data.results[2]?.quoteMatched).toBeUndefined();
    expect(result.observation).toContain('已写入 3 条评论。');
    expect(result.observation).toContain(`其中 ${p1Ref} 的 quote 在原文里找不到，已改为评论整段，不用重写。`);
    expect(result.observation).toContain('#zzzzzz 在当前文档里找不到，没有写入。');

    expect(store.getLatestVersion(documentId)?.version_number).toBe(2);
    expect(store.getEditorSnapshot(documentId).versionNumber).toBe(2);
    const saved = store.getDocument(documentId);
    const p1 = saved.content.find(root => root.attrs?.id === 'p1');
    const p2 = saved.content.find(root => root.attrs?.id === 'p2');
    const p1Annotations = MarkdownAnnotationsSchema.parse(p1?.attrs?.annotations ?? []);
    const p2Annotations = MarkdownAnnotationsSchema.parse(p2?.attrs?.annotations ?? []);
    expect(p1Annotations).toHaveLength(2);
    expect(p2Annotations).toHaveLength(1);
    expect(p1Annotations[0]).toMatchObject({
      content: '补一下依据',
      author: '逻辑检查',
      quote: { text: '再写方案' },
      meta: { source: 'review', reviewRunId: 'review-1', agentId: 'logicCheck', chunkIndex: 0 },
    });
    expect(p1Annotations[1]).toMatchObject({
      content: '这里也没写清',
      author: '逻辑检查',
      meta: { source: 'review', reviewRunId: 'review-1', agentId: 'logicCheck', chunkIndex: 0 },
    });
    expect(p1Annotations[1]?.quote).toBeUndefined();
    expect(p2Annotations[0]).toMatchObject({
      content: '整段再看看',
      author: '逻辑检查',
      meta: { source: 'review', reviewRunId: 'review-1', agentId: 'logicCheck', chunkIndex: 0 },
    });
    expect(p2Annotations[0]?.quote).toBeUndefined();
    expect([
      p1Annotations[0]?.id,
      p1Annotations[1]?.id,
      p2Annotations[0]?.id,
    ]).toEqual([
      result.data.results[0]?.annotationId,
      result.data.results[1]?.annotationId,
      result.data.results[2]?.annotationId,
    ]);
  });

  it('任何一条缺少 comment 时整次返回错误，不写入也不产生版本', async () => {
    const tool = new MarkdownCreateAnnotationsTool();
    const p1Ref = generateRefId('p1');
    const output = await tool.run({
      comments: [
        { ref: p1Ref, comment: '可以写入' },
        { ref: p1Ref, quote: '再写方案' },
      ],
    }, contextFor(reviewContext(1)));
    const result = ToolResultSchema.parse(JSON.parse(output));
    expect(result.data).toMatchObject({ createdCount: 0, skippedCount: 0, results: [] });
    expect(result.observation).toContain('comment');
    expect(tool.getExecutionSummary(output)).toBe('已写入 0 条评论。');
    expect(store.getLatestVersion(documentId)?.version_number).toBe(1);
    const p1 = store.getDocument(documentId).content.find(root => root.attrs?.id === 'p1');
    expect(MarkdownAnnotationsSchema.parse(p1?.attrs?.annotations ?? [])).toEqual([]);
  });
});

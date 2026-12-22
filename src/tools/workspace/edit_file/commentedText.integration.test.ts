import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RunIdSchema } from '@linnlabs/linnkit/contracts';
import {
  createMarkdownAnnotation,
  encodeMarkdownAnnotationComment,
  type DocumentCommentAuthor,
  WorkspaceEditFileResultSchema,
} from '@app/schemas';
import { createWorkspaceDocumentCommentOperations } from 'src/app-hosts/linnya/adapters/document-comments/createWorkspaceDocumentCommentOperations';
import { pluginWorkspaceVfsNodeTypeAccessPolicy } from 'src/app-hosts/linnya/plugin-registry/pluginWorkspaceVfsNodeTypeAccessPolicy';
import { createMarkdownDocumentStore } from 'src/app-hosts/linnya/application/markdown-image-assets';
import { createProjectLifecycle } from 'src/domains/projects';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { readWorkspaceVfsNode } from 'src/features/workspace/vfs/orchestration/readWorkspaceVfsNode';
import type { ToolContext } from 'src/tools/types';
import { EditFileTool } from './EditFileTool';

const locator = 'workspace:/方案.md';
const paragraph = (id: string, text: string) => ({
  type: 'rootBlock',
  attrs: { id },
  content: [{ type: 'baseBlock', attrs: { id: `${id}-inner` }, content: [{ type: 'text', text }] }],
});

let database: DatabaseService;
let projectId: string;
let documentId: string;
let context: ToolContext;

function create(...content: object[]): void {
  createMarkdownDocumentStore(database.getDb()).createDocument(documentId, { type: 'doc', content });
}

/** 用真实的评论入口写，注释里带着原文和前后文。 */
async function comment(part: string, words: string, author: DocumentCommentAuthor = { kind: 'user' }): Promise<void> {
  const operations = createWorkspaceDocumentCommentOperations({
    databaseService: database,
    publisher: { publish: () => {} },
  });
  const located = await operations.locate(documentId, part, words);
  if (located.status !== 'located') throw new Error(`找不到原文：${located.status}`);
  const result = await operations.apply(documentId, {
    type: 'create', commentId: `c-${part}-${words}`, part, quote: located.quote, body: '这里再想想',
  }, author);
  if (!result.success) throw new Error(result.code);
}

async function edit(old_string: string, new_string: string, replace_all = false) {
  const output = await new EditFileTool().run({ locator, old_string, new_string, replace_all }, context);
  return WorkspaceEditFileResultSchema.parse(JSON.parse(output)).data;
}

/** 与 edit_file 看到的同一份全文。 */
async function text(): Promise<string> {
  const result = await readWorkspaceVfsNode({
    db: database.getDb(), projectId, inode: documentId, maxChars: 100_000,
    nodeTypeAccessPolicy: pluginWorkspaceVfsNodeTypeAccessPolicy,
  });
  if (!result.ok) throw new Error(result.message);
  return result.text;
}

const annotationCount = (value: string, words: string) =>
  value.split('\n').filter(line => line.includes('"quote"') && line.includes(words)).length;

beforeEach(() => {
  database = new DatabaseService(':memory:');
  database.initialize();
  const db = database.getDb();
  projectId = createProjectLifecycle(db).create({ name: '项目' });
  const workspaceService = new WorkspaceService(db);
  documentId = workspaceService.createDocument(projectId, '方案.md', null, 'document');
  context = { databaseService: database, workspaceService, workspaceProjectId: projectId, conversationId: 'conversation' };
});

afterEach(async () => {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  database.close();
});

describe('edit_file 修改被评论的文字', () => {
  it('同一句话记在评论里不影响按正文定位，评论内容不动', async () => {
    create(paragraph('p1', '先做访谈，再写方案。'), paragraph('p2', '预算待定。'));
    await comment('p1', '再写方案');
    await comment('p2', '预算待定');

    expect((await edit('再写方案', '再写初稿')).replaced).toBe(1);
    const changed = await text();
    expect(changed).toContain('先做访谈，再写初稿。');
    expect(annotationCount(changed, '再写方案')).toBe(1);
  });

  it('正文里有多处时报不唯一，行号只列正文；全部替换也只换正文', async () => {
    create(paragraph('p1', '访谈三家。'), paragraph('p2', '访谈提纲见附录。'), paragraph('p3', '结论。'));
    await comment('p1', '访谈三家');
    const lines = (await text()).split('\n');
    const expected = lines.flatMap((line, index) => line.includes('访谈') && !line.startsWith('{') ? [index + 1] : []);
    expect(expected).toHaveLength(2);
    await expect(edit('访谈', '走访')).rejects.toThrow(`lines ${expected.join(', ')}.`);

    expect((await edit('访谈', '走访', true)).replaced).toBe(2);
    const changed = await text();
    expect(changed).toContain('走访三家。');
    expect(changed).toContain('走访提纲见附录。');
    expect(annotationCount(changed, '访谈三家')).toBe(1);
  });

  it('连着段落和自己写的评论一起改，或只改评论内容，都照旧', async () => {
    create(paragraph('p1', '先做访谈。'), paragraph('p2', '预算待定。'));
    const db = database.getDb();
    db.prepare('INSERT INTO conversations (conversation_id, title, project_id, created_at, last_event_at) VALUES (?, ?, ?, ?, ?)')
      .run('conversation', '测试对话', projectId, 1, 1);
    db.prepare('INSERT INTO runs (id, conversation_id, kind, status, parent_run_id, agent_spec_id, start_ts) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('run-agent', 'conversation', 'agent', 'running', null, 'default', 1);
    context = { ...context, runId: RunIdSchema.parse('run-agent') };
    // 与文件写入同一个身份；别人写的评论改不动，由批注保护的用例覆盖。
    await comment('p1', '先做访谈', { kind: 'agent', agentId: null, name: 'Linnya Agent', conversationId: 'conversation' });
    await edit('这里再想想', '这里已经想好');
    const annotated = await text();
    expect(annotated).toContain('这里已经想好');

    const start = annotated.indexOf('先做访谈');
    const end = annotated.indexOf('-->') + '-->'.length;
    await edit(annotated.slice(start, end), '先做问卷。');
    const changed = await text();
    expect(changed).toContain('先做问卷。');
    expect(changed).not.toContain('linnya-annotation:v1');
  });

  it.each([
    ['代码块', (sample: string) => ({
      type: 'codeBlock', attrs: { id: 'sample-inner', language: 'md' }, content: [{ type: 'text', text: sample }],
    })],
    ['HTML 块', (sample: string) => ({
      type: 'htmlBlock', attrs: { id: 'sample-inner', source: `<div>\n${sample}\n</div>` },
    })],
  ])('%s里照抄的批注是正文；后面列表项上真正的批注仍认得出', async (_name, blockWith) => {
    const sample = encodeMarkdownAnnotationComment(createMarkdownAnnotation({
      id: 'sample', content: '示例批注', author: 'User', timestamp: '2026-01-01T00:00:00.000Z', meta: { source: 'manual' },
    }));
    create(
      { type: 'rootBlock', attrs: { id: 'sample' }, content: [blockWith(sample)] },
      { type: 'rootBlock', attrs: { id: 'l1' }, content: [{
        type: 'listItemBlock', attrs: { id: 'l1-inner', listType: 'ordered', level: 0 }, content: [{ type: 'text', text: '示例说明在上面' }],
      }] },
    );
    await comment('l1', '示例说明');
    expect((await edit('示例批注', '改过的示例')).replaced).toBe(1);
    expect(await text()).toContain('改过的示例');
    expect((await edit('示例说明', '说明文字')).replaced).toBe(1);
    expect(await text()).toContain('1. 说明文字在上面');
  });

  it('正文里转义写法不同的字，不会改到评论里记着的原文上', async () => {
    create(paragraph('p1', '上限是 5*3 个。'), paragraph('p2', '结论。'));
    await comment('p1', '5*3');
    expect(await text()).toContain('5\\*3');
    await edit('5*3', '18');
    const changed = await text();
    expect(changed).toContain('上限是 18 个。');
    expect(annotationCount(changed, '5*3')).toBe(1);
  });
});

import { expect, it } from 'vitest';
import { MarkdownAnnotationsSchema, readMarkdownAnnotationAuthor } from '@app/schemas';
import {
  agentAnnotation, annotated, comment, setupAnnotatedDocument, userAnnotation,
} from './annotatedDocumentFixture';

type Doc = Awaited<ReturnType<typeof setupAnnotatedDocument>>;
const stored = (doc: Doc, index: number) =>
  MarkdownAnnotationsSchema.parse(doc.document().content[index]?.attrs?.annotations);
const reply = { id: 'r1', content: '已按意见修改', author: 'Linnya Agent', createdAt: '2026-09-05T00:00:00.000Z' };

it('只漏写用户批注、正文没变：批注原样保留，回执报无变化并说明没有删除', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a', 'b'], ['Beta']]);
  const original = doc.document();
  const receipt = await doc.write('Alpha\n\nBeta');
  expect(doc.document()).toEqual(original);
  expect(doc.pending()).toEqual([]);
  expect(receipt.data.changed).toBe(false);
  expect(receipt.observation).toContain('本次规范化后正文和评论无变化');
  expect(receipt.observation).toContain('缺少 2 条，没有删除');
  expect(receipt.observation).toContain('评论仍在文档里');
  expect(receipt.observation).not.toMatch(/条已删除|条已更新/);
});

it('用 edit_file 删掉用户批注并改正文：正文照常进入待确认，批注不受影响', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a'], ['Beta']]);
  const original = doc.document();
  const receipt = await doc.edit(annotated('Alpha', 'a'), 'Alpha 改写');
  expect(doc.pending().map(([id, operation, markdown]) => [id, operation, markdown])).toEqual([['b0', 'update', 'Alpha 改写']]);
  expect(doc.document()).toEqual(original);
  expect(receipt.data.changed).toBe(true);
  expect(receipt.observation).toContain('缺少 1 条，没有删除');
  await doc.decide('accept');
  expect(stored(doc, 0)).toEqual([userAnnotation('a')]);
});

it('同一段里漏写多条批注：只删自己写且没有别人回复的，其余保留，回执分别计数', async () => {
  const review = { ...agentAnnotation('v'), author: '审阅', meta: { source: 'review' as const, agentId: 'default_review' } };
  const answered = { ...agentAnnotation('h'), replies: [{ ...reply, author: 'User', meta: { source: 'manual' as const } }] };
  const doc = await setupAnnotatedDocument([['Alpha', 'a', agentAnnotation('g'), review, answered]], {
    runs: [{ runId: 'run-default', agentSpecId: 'default' }],
    runId: 'run-default',
  });
  const receipt = await doc.write('Alpha');
  expect(doc.annotations()).toEqual([['b0', ['a', 'v', 'h']]]);
  expect(receipt.data.changed).toBe(true);
  expect(receipt.observation).toContain('评论 1 条已删除');
  expect(receipt.observation).toContain('缺少 3 条，没有删除');
});

it('改写用户批注的内容不会保存；改掉来源再删除也不行', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a']]);
  const receipt = await doc.edit('用户批注 a', '被改写的批注');
  expect(stored(doc, 0)).toEqual([userAnnotation('a')]);
  expect(receipt.data.changed).toBe(false);
  expect(receipt.observation).toContain('改动了 1 条，改动没有保存');

  await doc.write(annotated('Alpha', { ...userAnnotation('a'), author: 'AI', meta: { source: 'agent' } }));
  await doc.write('Alpha');
  expect(stored(doc, 0)).toEqual([userAnnotation('a')]);
});

it('可以给用户批注追加回复，回复记在写入者名下；已解决、改内容和删用户的回复都不保存', async () => {
  const fromUser = { ...reply, id: 'r0', content: '请核对', author: 'User', meta: { source: 'manual' as const } };
  const original = { ...userAnnotation('a'), replies: [fromUser] };
  const doc = await setupAnnotatedDocument([['Alpha', original]], {
    runs: [{
      runId: 'run-codex', agentSpecId: null,
      externalSender: { entry: 'linnya_cli', name: 'Codex' },
    }],
    runId: 'run-codex',
  });
  // 注释里自称是用户写的也不采信，否则 Agent 能替用户说话。
  const receipt = await doc.write(annotated('Alpha', {
    ...original, replies: [fromUser, { ...reply, author: 'User', meta: { source: 'manual' as const } }],
  }));
  const replied = {
    ...original,
    replies: [
      fromUser,
      { ...reply, author: 'Codex', meta: { source: 'external' as const, conversationId: 'annotated-document' } },
    ],
  };
  expect(receipt.observation).toContain('评论 1 条已更新');
  expect(receipt.observation).not.toContain('原样保留');
  expect(stored(doc, 0)).toEqual([replied]);

  const resolvedAt = '2026-09-06T00:00:00.000Z';
  const resolved = { state: 'resolved' as const, resolvedAt, updatedAt: resolvedAt };
  const mixed = await doc.write(annotated('Alpha', { ...replied, ...resolved, content: '被改写的批注', replies: [] }));
  // 只有自己写的那条回复能删。
  expect(stored(doc, 0)).toEqual([{ ...original, updatedAt: resolvedAt }]);
  expect(mixed.observation).toContain('评论 1 条已更新');
  expect(mixed.observation).toContain('改动了 1 条，改动没有保存');
});

it('用户批注所在段落被删除时仍随段落等待决定，不算漏写', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a'], ['Beta']]);
  expect((await doc.write('Beta')).observation).not.toContain('评论');
  expect((await doc.write('Beta')).observation).not.toContain('原样保留');
  await doc.decide('accept');
  expect(doc.annotations()).toEqual([['b1', []]]);
});

it('没有运行记录的调用仍能写，新建文档的批注记在没报名字的外部调用方名下', async () => {
  const doc = await setupAnnotatedDocument([['Alpha']]);
  const copied = {
    ...userAnnotation('copied'), state: 'resolved' as const, resolvedAt: reply.createdAt,
    replies: [{ ...reply, author: 'User', meta: { source: 'manual' as const } }],
  };
  const created = await doc.createWithAnnotations(
    `标题\n\n<!-- 待核对来源 -->\n\n正文\n\n${comment(copied)}`,
  );
  expect(created.map(({ content, author, meta }) => ({ content, author, meta }))).toEqual([
    { content: '待核对来源', author: 'Linnya CLI', meta: { source: 'external', conversationId: 'annotated-document' } },
    { content: '用户批注 copied', author: 'Linnya CLI', meta: { source: 'external', conversationId: 'annotated-document' } },
  ]);
  expect(created.map(readMarkdownAnnotationAuthor)).toEqual([
    { kind: 'external', name: null, conversationId: 'annotated-document' },
    { kind: 'external', name: null, conversationId: 'annotated-document' },
  ]);
  expect(created[1]).toMatchObject({ state: 'confirmed', resolvedAt: null });
  expect(created[1]?.replies).toEqual([{
    ...reply, author: 'Linnya CLI', meta: { source: 'external', conversationId: 'annotated-document' },
  }]);
  expect(await doc.createWithAnnotations('标题\n\n正文', { locator: 'workspace:/plain.md' })).toEqual([]);
});

it('具名 Agent 用 write_file 新建带评论的文档，评论作者是它的名字', async () => {
  const doc = await setupAnnotatedDocument([['Alpha']], {
    runs: [{ runId: 'run-research', agentSpecId: 'research_v1' }],
    runId: 'run-research',
  });
  const created = await doc.createWithAnnotations('标题\n\n<!-- 核对来源 -->');
  expect(created).toHaveLength(1);
  expect(created[0]?.author).toBe('研究');
  expect(created[0]?.meta).toEqual({
    source: 'agent', agentId: 'research_v1', conversationId: 'annotated-document',
  });
  expect(readMarkdownAnnotationAuthor(created[0]!)).toEqual({
    kind: 'agent', agentId: 'research_v1', name: '研究', conversationId: 'annotated-document',
  });
});

it('自报为 Codex 的外部调用用 edit_file 新增评论，评论作者是外部名称 Codex', async () => {
  const doc = await setupAnnotatedDocument([['Alpha']], {
    runs: [{
      runId: 'run-codex', agentSpecId: null,
      externalSender: { entry: 'linnya_cli', name: 'Codex' },
    }],
    runId: 'run-codex',
  });
  const receipt = await doc.edit('Alpha', 'Alpha\n\n<!-- 外部意见 -->');
  expect(receipt.data.changed).toBe(true);
  const annotations = MarkdownAnnotationsSchema.parse(doc.document().content[0]?.attrs?.annotations);
  expect(annotations).toHaveLength(1);
  expect(annotations[0]).toMatchObject({
    content: '外部意见',
    author: 'Codex',
    meta: { source: 'external', conversationId: 'annotated-document' },
  });
  expect(readMarkdownAnnotationAuthor(annotations[0]!)).toEqual({
    kind: 'external', name: 'Codex', conversationId: 'annotated-document',
  });
});

it('外部调用的子任务沿用根运行的署名，不能移除默认 Agent 的批注', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', agentAnnotation('original')]], {
    runs: [
      { runId: 'root', agentSpecId: null, externalSender: { entry: 'linnya_cli', name: 'Codex' } },
      { runId: 'child', agentSpecId: 'research_v1', parentRunId: 'root' },
    ],
    runId: 'child',
  });
  await doc.write('Alpha');
  expect(stored(doc, 0)).toEqual([agentAnnotation('original')]);
  const created = await doc.createWithAnnotations('正文\n\n<!-- 补充 -->');
  expect(readMarkdownAnnotationAuthor(created[0]!)).toMatchObject({ kind: 'external', name: 'Codex' });
});

it('不同 Agent 写同一文档：乙整篇重写漏写甲的评论时保留，甲自己漏写时删除', async () => {
  const doc = await setupAnnotatedDocument([['Alpha']], {
    runs: [
      { runId: 'run-a', agentSpecId: 'default' },
      { runId: 'run-b', agentSpecId: 'research_v1' },
    ],
    runId: 'run-a',
  });
  await doc.write('Alpha\n\n<!-- 甲的意见 -->');
  const [annotation] = MarkdownAnnotationsSchema.parse(doc.document().content[0]?.attrs?.annotations);
  expect(annotation).toMatchObject({
    content: '甲的意见',
    author: 'Linnya Agent',
    meta: { source: 'agent', conversationId: 'annotated-document' },
  });
  expect(readMarkdownAnnotationAuthor(annotation!)).toMatchObject({
    kind: 'agent', agentId: null, name: 'Linnya Agent', conversationId: 'annotated-document',
  });

  const byB = await doc.write('Alpha', { runId: 'run-b' });
  expect(doc.annotations()).toEqual([['b0', [annotation!.id]]]);
  expect(byB.observation).toContain('缺少 1 条，没有删除');

  const byA = await doc.write('Alpha', { runId: 'run-a' });
  expect(doc.annotations()).toEqual([['b0', []]]);
  expect(byA.observation).toContain('评论 1 条已删除');
});

it('自动接受模式：漏写用户批注时正文直接改、批注保留；删除段落时转存评论', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a'], ['Beta', 'b'], ['Gamma']]);
  doc.autoAccept();
  const rewritten = await doc.edit(annotated('Alpha', 'a'), 'Alpha 改写');
  expect(stored(doc, 0)).toEqual([userAnnotation('a')]);
  expect(rewritten.observation).toContain('缺少 1 条，没有删除');
  const removed = await doc.write(`${annotated('Alpha 改写', 'a')}\n\nGamma`);
  expect(removed.observation).not.toContain('原样保留');
  expect(removed.observation).not.toContain('条已删除');
  expect(doc.annotations()).toEqual([['b0', ['a']], ['b2', []]]);
  expect(doc.detachedComments()).toEqual(['用户批注 b']);
  expect(doc.pending()).toEqual([]);
});

it('写入前已等待删除的段落，自动接受模式下写回时批注仍在', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a'], ['Beta']]);
  await doc.write('Beta');
  doc.autoAccept();
  // 当前稿里看不到待删段落的批注，写回正文时自然不带它，不能当成要求删除。
  await doc.write('Alpha\n\nBeta');
  expect(doc.annotations()).toEqual([['b0', ['a']], ['b1', []]]);
  expect(doc.pending()).toEqual([]);
});

import { expect, it } from 'vitest';
import { MarkdownAnnotationsSchema } from '@app/schemas';
import {
  agentAnnotation, annotated, comment, setupAnnotatedDocument, userAnnotation,
} from './annotatedDocumentFixture';

type Doc = Awaited<ReturnType<typeof setupAnnotatedDocument>>;
const stored = (doc: Doc, index: number) =>
  MarkdownAnnotationsSchema.parse(doc.document().content[index]?.attrs?.annotations);
const reply = { id: 'r1', content: '已按意见修改', author: 'AI', createdAt: '2026-09-05T00:00:00.000Z' };

it('只漏写用户批注、正文没变：批注原样保留，回执报无变化并说明没有删除', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a', 'b'], ['Beta']]);
  const original = doc.document();
  const receipt = await doc.write('Alpha\n\nBeta');
  expect(doc.document()).toEqual(original);
  expect(doc.pending()).toEqual([]);
  expect(receipt.data.changed).toBe(false);
  expect(receipt.observation).toContain('本次规范化后正文和批注无变化');
  expect(receipt.observation).toContain('缺少 2 条，没有删除');
  expect(receipt.observation).toContain('批注仍在文档里');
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

it('同一段里漏写多条批注：Agent 和审阅写的删除，用户写的保留，回执分别计数', async () => {
  const review = { ...agentAnnotation('v'), meta: { source: 'review' as const } };
  const doc = await setupAnnotatedDocument([['Alpha', 'a', agentAnnotation('g'), review]]);
  const receipt = await doc.write('Alpha');
  expect(doc.annotations()).toEqual([['b0', ['a']]]);
  expect(receipt.data.changed).toBe(true);
  expect(receipt.observation).toContain('批注 2 条已删除');
  expect(receipt.observation).toContain('缺少 1 条，没有删除');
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

it('可以给用户批注追加回复、标为已解决；同时改内容或删旧回复时只保存允许的部分', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a']]);
  const replied = { ...userAnnotation('a'), replies: [reply] };
  const receipt = await doc.write(annotated('Alpha', replied));
  expect(receipt.observation).toContain('批注 1 条已更新');
  expect(receipt.observation).not.toContain('原样保留');
  expect(stored(doc, 0)).toEqual([replied]);

  const resolvedAt = '2026-09-06T00:00:00.000Z';
  const resolved = { state: 'resolved' as const, resolvedAt, updatedAt: resolvedAt };
  const mixed = await doc.write(annotated('Alpha', { ...replied, ...resolved, content: '被改写的批注', replies: [] }));
  expect(stored(doc, 0)).toEqual([{ ...replied, ...resolved }]);
  expect(mixed.observation).toContain('批注 1 条已更新');
  expect(mixed.observation).toContain('改动了 1 条，改动没有保存');
});

it('用户批注所在段落被删除时仍随段落等待决定，不算漏写', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a'], ['Beta']]);
  expect((await doc.write('Beta')).observation).not.toContain('批注');
  expect((await doc.write('Beta')).observation).not.toContain('用户写的批注');
  await doc.decide('accept');
  expect(doc.annotations()).toEqual([['b1', []]]);
});

it('新建文档时写入的批注归写入者，不冒充用户，之后仍能由文件写入删除', async () => {
  const doc = await setupAnnotatedDocument([['Alpha']]);
  const created = await doc.createWithAnnotations(
    `标题\n\n<!-- 待核对来源 -->\n\n正文\n\n${comment({ ...userAnnotation('copied'), replies: [reply] })}`,
  );
  expect(created.map(({ content, author, meta }) => ({ content, author, meta }))).toEqual([
    { content: '待核对来源', author: 'AI', meta: { source: 'agent' } },
    { content: '用户批注 copied', author: 'AI', meta: { source: 'agent' } },
  ]);
  expect(created[1]?.replies).toEqual([reply]);
  expect(await doc.createWithAnnotations('标题\n\n正文')).toEqual([]);
});

it('自动接受模式：漏写用户批注时正文直接改、批注保留；删除段落时批注随段落当场移除', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a'], ['Beta', 'b'], ['Gamma']]);
  doc.autoAccept();
  const rewritten = await doc.edit(annotated('Alpha', 'a'), 'Alpha 改写');
  expect(stored(doc, 0)).toEqual([userAnnotation('a')]);
  expect(rewritten.observation).toContain('缺少 1 条，没有删除');
  const removed = await doc.write(`${annotated('Alpha 改写', 'a')}\n\nGamma`);
  expect(removed.observation).not.toContain('原样保留');
  expect(doc.annotations()).toEqual([['b0', ['a']], ['b2', []]]);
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

import { expect, it } from 'vitest';
import { agentAnnotation, annotated, comment, setupAnnotatedDocument } from './annotatedDocumentFixture';

type Doc = Awaited<ReturnType<typeof setupAnnotatedDocument>>;
/** 原有段落用固定编号；新增段落编号随机，只看正文。顺序与文档一致。 */
function proposals(doc: Doc) {
  const rows = new Map(doc.pending().map(row => [row[0], row]));
  return doc.annotations().flatMap(([id]) => {
    const row = typeof id === 'string' ? rows.get(id) : undefined;
    return row ? [`${row[1] === 'insert' ? '新' : row[0]} ${row[1]} ${row[2]}`.trim()] : [];
  });
}

it('删掉第一段并按批注改第二段：第一段记为删除、第二段记为修改，两段批注都保留', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a'], ['Beta', 'b'], ['Gamma']]);
  const original = doc.document();
  const receipt = await doc.write(`${annotated('Beta 改写', 'b')}\n\nGamma`);
  expect(proposals(doc)).toEqual(['b0 delete', 'b1 update Beta 改写']);
  expect(receipt.observation).not.toContain('批注');
  await doc.decide('reject');
  expect(doc.document()).toEqual(original);

  await doc.write(`${annotated('Beta 改写', 'b')}\n\nGamma`);
  await doc.decide('accept');
  expect(doc.annotations()).toEqual([['b1', ['b']], ['b2', []]]);
});

it('先删第一段、下一轮再改第二段，待删段落不会被借去承载第二段的改写', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a'], ['Beta', 'b']]);
  await doc.write(annotated('Beta', 'b'));
  await doc.edit('Beta', 'Beta 改写');
  expect(proposals(doc)).toEqual(['b0 delete', 'b1 update Beta 改写']);
  expect(doc.annotations()).toEqual([['b0', ['a']], ['b1', ['b']]]);
});

it('一段有多条批注时整段认作同一段，去掉的那条 Agent 批注被删除', async () => {
  const doc = await setupAnnotatedDocument([['Alpha'], ['Beta', agentAnnotation('b1'), 'b2']]);
  await doc.write(`Beta 改写\n\n${comment(agentAnnotation('b1'))}\n\n${comment('b2')}`);
  expect(proposals(doc)).toEqual(['b0 delete', 'b1 update Beta 改写']);
  await doc.write(`Beta 再改\n\n${comment('b2')}`);
  expect(proposals(doc)).toEqual(['b0 delete', 'b1 update Beta 再改']);
  expect(doc.annotations()).toEqual([['b0', []], ['b1', ['b2']]]);
});

it('两段文字相同时按批注编号认出留下的是哪一段', async () => {
  const doc = await setupAnnotatedDocument([['同文', 'a'], ['同文', 'b']]);
  await doc.write(annotated('同文', 'b'));
  expect(proposals(doc)).toEqual(['b0 delete']);
  expect(doc.annotations()).toEqual([['b0', ['a']], ['b1', ['b']]]);
});

it('拆成两段时，带批注的那一段是原段落，另一段是新增', async () => {
  const doc = await setupAnnotatedDocument([['Alpha 与 Beta', 'a'], ['Gamma']]);
  await doc.write(`Alpha\n\n${annotated('Beta', 'a')}\n\nGamma`);
  expect(proposals(doc)).toEqual(['新 insert Alpha', 'b0 update Beta']);
  await doc.decide('accept');
  expect(doc.annotations().map(([, annotations]) => annotations)).toEqual([[], ['a'], []]);
});

it('合并两段时要去掉其中一段的批注注释；照提示重试后两条批注都还在', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a'], ['Beta', 'b']]);
  const original = doc.document();
  await expect(doc.write(`Alpha 与 Beta\n\n${comment('a')}\n\n${comment('b')}`))
    .rejects.toThrow(/批注 b 所在的段落 #\w+ 已经不在正文里.*连同该段的批注注释一起删除/);
  expect(doc.document()).toEqual(original);
  expect(doc.pending()).toEqual([]);

  await doc.write(annotated('Alpha 与 Beta', 'a'));
  expect(proposals(doc)).toEqual(['b0 update Alpha 与 Beta', 'b1 delete']);
  expect(doc.document()).toEqual(original);
});

it.each([
  { name: '首段', target: `${comment('a')}\n\n${annotated('Beta', 'b')}\n\nGamma`, id: 'a' },
  { name: '中间段', target: `${annotated('Alpha', 'a')}\n\n${comment('b')}\n\nGamma`, id: 'b' },
])('只删$name的文字、留下批注注释：整次不写入，并说明要连注释一起删', async ({ target, id }) => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a'], ['Beta', 'b'], ['Gamma']]);
  const original = doc.document();
  await expect(doc.write(target)).rejects
    .toThrow(new RegExp(`批注 ${id} 所在的段落 #\\w+ 已经不在正文里.*连同该段的批注注释一起删除`));
  expect(doc.document()).toEqual(original);
  expect(doc.pending()).toEqual([]);
});

it('批注注释被挪到另一段原文后面时不改认段落，提示放回原处', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a'], ['Beta']]);
  await expect(doc.write(`Alpha\n\n${annotated('Beta', 'a')}`)).rejects
    .toThrow(/批注 a 属于段落 #\w+，不能移到段落 #\w+.*放回/);
  await expect(doc.write(`Alpha\n\n${annotated('Beta 改写', 'a')}`)).rejects.toThrow('批注 a 属于段落');
  expect(doc.pending()).toEqual([]);
});

it('两段都改写且批注注释跟到后一段时，以编号为准，最终正文与 Agent 写的一致', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a'], ['Beta']]);
  await doc.write(`第一段改写\n\n${annotated('第二段改写', 'a')}`);
  expect(proposals(doc)).toEqual(['新 insert 第一段改写', 'b0 update 第二段改写', 'b1 delete']);
  expect(doc.currentText()).toBe(`第一段改写\n\n${annotated('第二段改写', 'a')}`);
});

it('同一编号出现两次仍整次拒绝', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a'], ['Beta']]);
  await expect(doc.write(`Alpha\n\n${comment('a')}\n\n${comment('a')}\n\nBeta`)).rejects.toThrow('重复声明批注: a');
  await expect(doc.write(`${annotated('Alpha', 'a')}\n\n${annotated('Beta', 'a')}`)).rejects.toThrow('批注 a 属于段落');
  expect(doc.pending()).toEqual([]);
});

it.each([
  { name: '普通改写', target: 'Alpha\n\nBeta 改写\n\nGamma', expected: ['b1 update Beta 改写'] },
  { name: '删首段并改下一段', target: 'Beta 改写\n\nGamma', expected: ['b0 update Beta 改写', 'b1 delete'] },
  { name: '首段移到末尾', target: 'Beta\n\nGamma\n\nAlpha', expected: ['b0 delete', '新 insert Alpha'] },
  { name: '合并两段', target: 'Alpha 与 Beta\n\nGamma', expected: ['b0 update Alpha 与 Beta', 'b1 delete'] },
  { name: '拆成两段', target: 'Al\n\npha\n\nBeta\n\nGamma', expected: ['b0 update Al', '新 insert pha'] },
])('没有批注时$name的对齐结果保持原样', async ({ target, expected }) => {
  const doc = await setupAnnotatedDocument([['Alpha'], ['Beta'], ['Gamma']]);
  await doc.write(target);
  expect(proposals(doc)).toEqual(expected);
});

import { expect, it } from 'vitest';
import { MarkdownAnnotationsSchema } from '@app/schemas';
import { agentAnnotation, annotated, comment, setupAnnotatedDocument } from './annotatedDocumentFixture';

const occurrences = (text: string, part: string) => text.split(part).length - 1;

it.each(['accept', 'reject'] as const)('改写带批注的段落后接着改另一段：批注仍在当前稿里，单块%s后只保留一份', async mode => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a'], ['Beta', 'b'], ['Gamma']]);
  const original = doc.document();
  await doc.edit('Alpha', 'Alpha 改写');
  const current = await doc.read();
  expect(current).toContain('Alpha 改写');
  expect(occurrences(current, '用户批注 a')).toBe(1);

  const receipt = await doc.edit('Gamma', 'Gamma 改写');
  expect(receipt.observation).not.toContain('评论');
  expect(doc.document()).toEqual(original);

  await doc.decide(mode, 'b0');
  expect(doc.annotations()).toEqual([['b0', ['a']], ['b1', ['b']], ['b2', []]]);
  expect(doc.pending().map(([id]) => id)).toEqual(['b2']);
  expect(occurrences(await doc.read(), '用户批注 a')).toBe(1);
});

it('当前稿原样写回算无变化，搜索行号、回执计量与 read_file 一致并包含待修改段落的批注', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a'], ['Beta']]);
  const target = `${annotated('Alpha 改写', 'a')}\n\nBeta`;
  const receipt = await doc.write(target);
  const pending = doc.pending();
  expect(receipt.data.text_metrics?.characters).toBe([...target].length);
  expect(doc.currentText()).toBe(target);
  const line = target.split('\n').findIndex(text => text.includes('用户批注 a')) + 1;
  expect(await doc.grepLines('用户批注 a')).toEqual([line]);

  const repeated = await doc.write(target);
  expect(repeated.observation).toContain('本次规范化后正文和评论无变化');
  expect(doc.pending()).toEqual(pending);
});

it('待修改段落上的 Agent 批注可以编辑、新增和删除', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', agentAnnotation('a')], ['Beta']], {
    runs: [{ runId: 'run-default', agentSpecId: 'default' }],
    runId: 'run-default',
  });
  await doc.edit('Alpha', 'Alpha 改写');
  expect((await doc.edit('Agent 批注 a', '修改后的批注')).observation).toContain('评论 1 条已更新');
  expect((await doc.edit('Alpha 改写\n', 'Alpha 改写\n\n<!-- 补充来源 -->\n')).observation).toContain('评论 1 条已创建');
  const annotations = MarkdownAnnotationsSchema.parse(doc.document().content[0]?.attrs?.annotations);
  expect(annotations.map(item => item.content)).toEqual(['修改后的批注', '补充来源']);
  // Agent 已经看到批注，保留段落却去掉它，仍是删除批注。
  expect((await doc.write('Alpha 改写\n\nBeta')).observation).toContain('评论 2 条已删除');
  expect(doc.annotations()).toEqual([['b0', []], ['b1', []]]);
});

it('待删段落换成新内容后，后续写入仍能看到并保留原段落的批注', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a'], ['Beta']]);
  const original = doc.document();
  await doc.write('Beta');
  await doc.write('新的开头\n\nBeta');
  expect(await doc.read()).toContain('用户批注 a');
  await doc.edit('Beta', 'Beta 改写');
  expect(doc.document()).toEqual(original);
});

it('尚未接受的新增段落上的批注同样留在当前稿里，接受后只有一份', async () => {
  const doc = await setupAnnotatedDocument([['Alpha']]);
  await doc.write('Alpha\n\n新增段落');
  await doc.write('Alpha\n\n新增段落\n\n<!-- 补充来源 -->');
  await doc.edit('Alpha', 'Alpha 改写');
  await doc.decide('accept');
  const annotations = MarkdownAnnotationsSchema.parse(doc.document().content[1]?.attrs?.annotations);
  expect(annotations.map(item => item.content)).toEqual(['补充来源']);
});

it('清空段落文字但保留批注时，当前稿用空段落锚点承载批注，后续写入不丢', async () => {
  const doc = await setupAnnotatedDocument([['Alpha', 'a'], ['Beta']]);
  const target = `<!-- linnya-annotation-anchor:v1 empty-block -->\n\n${comment('a')}\n\nBeta`;
  await doc.write(target);
  expect(doc.currentText()).toBe(target);
  await doc.edit('Beta', 'Beta 改写');
  await doc.decide('accept');
  expect(doc.annotations()).toEqual([['b0', ['a']], ['b1', []]]);
});

it('嵌套列表项改写后，批注按待审父项的内容列缩进，不打断后面的子项', async () => {
  const doc = await setupAnnotatedDocument([['占位']]);
  await doc.write('9. 父项\n   - 子项\n   - 末项');
  await doc.decide('accept');
  await doc.write('9. 父项\n   - 子项\n\n     <!-- 备注 -->\n   - 末项');
  const current = doc.currentText();
  await doc.write(current.replace('子项', '子项改写'));
  await doc.write(doc.currentText().replace('9. 父项', '10. 父项').replace(/^ {3}/gm, '    '));
  const renumbered = doc.currentText();
  expect(renumbered).toMatch(/^10\. 父项\n {4}- 子项改写\n\n {6}<!-- linnya-annotation:v1\n {6}\{.*"备注".*\}\n {6}-->\n {4}- 末项$/);
  expect((await doc.write(renumbered)).observation).toContain('无变化');
});

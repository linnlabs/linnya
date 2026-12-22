import { describe, expect, it } from 'vitest';
import { annotated, proposals, setupAnnotatedDocument } from './annotatedDocumentFixture';

const fog = '清晨的河面起了一层薄雾，渡船推迟到八点才离岸。';
const north = '上午在北岸取了六个水样，水温比上周低了两度。';
const northEdited = '上午在北岸取了八个水样，水温比上周低了三度。';
const south = '午后转到南岸，测流仪的读数波动较大，需要择日补测。';
const southEdited = '午后转到南岸，测流仪的读数波动很大，已经择日补测。';
const check = '出发前核对了仪器编号，三台测流仪都在有效期内。';

describe('段落数不同时按文字相似度认出多出来的是哪几段', () => {
  it.each([
    {
      name: '在一段前面加一段，并改这一段', target: [fog, check, northEdited, south],
      expected: [`新 insert ${check}`, `b1 update ${northEdited}`],
    },
    {
      name: '在一段后面加一段，并改这一段', target: [fog, northEdited, check, south],
      expected: [`b1 update ${northEdited}`, `新 insert ${check}`],
    },
    {
      name: '删一段，并改下一段', target: [northEdited, south],
      expected: ['b0 delete', `b1 update ${northEdited}`],
    },
    {
      name: '改一段，并删下一段', target: [fog, northEdited],
      expected: [`b1 update ${northEdited}`, 'b2 delete'],
    },
    {
      name: '拆成两段', target: [fog, '上午在北岸取了六个水样。', '水温比上周低了两度，其余指标没有明显变化。', south],
      expected: ['b1 update 上午在北岸取了六个水样。', '新 insert 水温比上周低了两度，其余指标没有明显变化。'],
    },
    {
      name: '合并两段', target: [fog, `${north}午后转到南岸。`],
      expected: [`b1 update ${north}午后转到南岸。`, 'b2 delete'],
    },
    {
      name: '连续几段都改，又在中间加一段', target: [`${fog}船上共六人。`, northEdited, check, southEdited],
      expected: [`b0 update ${fog}船上共六人。`, `b1 update ${northEdited}`, `新 insert ${check}`, `b2 update ${southEdited}`],
    },
    {
      name: '整篇重写成毫不相干的文字，又多出一段', target: ['ABCD', 'EFGH', 'IJKL', 'MNOP'],
      expected: ['b0 update ABCD', 'b1 update EFGH', 'b2 update IJKL', '新 insert MNOP'],
    },
    {
      name: '段落数相同时仍按位置逐段对应', target: [northEdited, southEdited, `${fog}船上共六人。`],
      expected: [`b0 update ${northEdited}`, `b1 update ${southEdited}`, `b2 update ${fog}船上共六人。`],
    },
  ])('$name', async ({ target, expected }) => {
    const paragraphs = [[fog], [north], [south]] as const;
    const written = target.join('\n\n');
    const doc = await setupAnnotatedDocument(paragraphs);
    const original = doc.document();
    await doc.write(written);
    expect(proposals(doc)).toEqual(expected);
    // 配对只影响怎样呈现，写入后的当前稿、接受与拒绝的结果都不受它影响。
    expect(doc.currentText()).toBe(written);
    await doc.decide('reject');
    expect(doc.document()).toEqual(original);
    await doc.write(written);
    await doc.decide('accept');
    expect(doc.currentText()).toBe(written);
  });

  it('只接受新增、拒绝改写时，留下的是原段落和新段落', async () => {
    const doc = await setupAnnotatedDocument([[fog], [north], [south]]);
    await doc.write([fog, check, northEdited, south].join('\n\n'));
    const inserted = doc.annotations().map(([id]) => id).find(id => id !== 'b0' && id !== 'b1' && id !== 'b2');
    if (typeof inserted !== 'string') throw new Error('Missing inserted block');
    await doc.decide('accept', inserted);
    await doc.decide('reject', 'b1');
    expect(doc.currentText()).toBe([fog, check, north, south].join('\n\n'));
    expect(doc.pending()).toEqual([]);
  });

  it('英文段落同样适用', async () => {
    const doc = await setupAnnotatedDocument([['The ferry left at eight because of fog.'], ['We took six samples on the north bank.']]);
    await doc.write('All meters were checked first.\n\nThe ferry left at nine because of thick fog.\n\nWe took eight samples on the north bank.');
    expect(proposals(doc)).toEqual([
      '新 insert All meters were checked first.',
      'b0 update The ferry left at nine because of thick fog.',
      'b1 update We took eight samples on the north bank.',
    ]);
  });

  it('有序列表开头插入一项：后面各项只是编号顺延，不会互相认错', async () => {
    const doc = await setupAnnotatedDocument([['占位']]);
    await doc.write('1. 取水样\n2. 测流速\n3. 写记录');
    await doc.decide('accept');
    const ids = doc.annotations().map(([id]) => id);
    await doc.write('1. 查仪器\n2. 取水样\n3. 测流速\n4. 写记录');
    const pending = new Map(doc.pending().map(([id, operation, markdown]) => [id, `${operation} ${markdown}`]));
    expect(ids.map(id => typeof id === 'string' ? pending.get(id) : undefined))
      .toEqual(['update 2. 取水样', 'update 3. 测流速', 'update 4. 写记录']);
    expect([...pending.values()]).toContain('insert 1. 查仪器');
  });
});

describe('被删段落的批注不会转到相邻的改写段落上', () => {
  it('同一次写入里删掉带批注的段落、改写下一段：批注随被删段落等待决定', async () => {
    const doc = await setupAnnotatedDocument([[fog, 'a'], [north], [south]]);
    const original = doc.document();
    const receipt = await doc.write([northEdited, south].join('\n\n'));
    expect(proposals(doc)).toEqual(['b0 delete', `b1 update ${northEdited}`]);
    expect(receipt.observation).not.toContain('批注');
    expect(doc.document()).toEqual(original);
    await doc.decide('accept');
    expect(doc.annotations()).toEqual([['b1', []], ['b2', []]]);
  });

  it('分两次写入时，待删段落不会被借去承载下一段的改写', async () => {
    const doc = await setupAnnotatedDocument([[fog, 'a'], [north], [south]]);
    await doc.write([north, south].join('\n\n'));
    await doc.edit(north, northEdited);
    expect(proposals(doc)).toEqual(['b0 delete', `b1 update ${northEdited}`]);
    expect(doc.annotations()).toEqual([['b0', ['a']], ['b1', []], ['b2', []]]);
    await doc.decide('accept');
    expect(doc.annotations()).toEqual([['b1', []], ['b2', []]]);
  });

  it('批注编号优先于文字相似度', async () => {
    const doc = await setupAnnotatedDocument([[fog, 'a'], [north, 'b'], [south]]);
    await doc.write([annotated(northEdited, 'a'), south].join('\n\n'));
    expect(proposals(doc)).toEqual([`b0 update ${northEdited}`, 'b1 delete']);
    expect(doc.annotations()).toEqual([['b0', ['a']], ['b1', ['b']], ['b2', []]]);
  });
});

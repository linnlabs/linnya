import { describe, expect, it } from 'vitest';
import type { JsonValue } from '@app/schemas';
import { findTextMentions, linkTextMention, locateTextMention, readMentionPhrase, readReferenceOccurrences } from '../features/reference-occurrences';
import { readReferenceSectionTitle, readWorkspaceReferenceRoots } from '../references';

const text = (value: string, marks?: JsonValue[]): JsonValue => (marks ? { type: 'text', text: value, marks } : { type: 'text', text: value });
const reference = (referenceId: string): JsonValue => ({ type: 'documentReference', attrs: { documentId: 'interview', referenceId } });
const paragraph = (id: string, content: JsonValue[]): JsonValue => ({ type: 'rootBlock', attrs: { id }, content: [{ type: 'baseBlock', content }] });
const heading = (id: string, level: number, value: string): JsonValue => ({ type: 'rootBlock', attrs: { id }, content: [{ type: 'headingBlock', attrs: { level }, content: [text(value)] }] });
const code = (id: string, value: string): JsonValue => ({ type: 'rootBlock', attrs: { id }, content: [{ type: 'codeBlock', content: [text(value)] }] });

// 采购周报：结论段里引用访谈纪要，风险段里只写了名字没建引用，代码和链接里也写了名字。
const weekly: JsonValue = { type: 'doc', content: [
  heading('title', 1, '采购周报'),
  heading('summary', 2, '本周结论'),
  paragraph('s1', [text('三家报价已经复核。首选北辰材料，Delta Supply 作为加急备选。原话出处 '), reference('ref-1'), text('，以访谈为准。后面还有别的安排。')]),
  heading('risk', 2, '风险'),
  paragraph('r1', [text('上次的供应商访谈纪要里说北辰交期偏长，'), text('供应商访谈纪要', [{ type: 'bold' }]), text('.md 要再看一遍。')]),
  paragraph('r2', [text('链接 '), text('供应商访谈纪要', [{ type: 'link', attrs: { href: 'https://example.com' } }]), text(' 和 '), text('供应商访谈纪要', [{ type: 'code' }]), text(' 不算。')]),
  code('c1', '供应商访谈纪要 也不算'),
] };
const label = (node: { readonly type?: JsonValue }) => (node.type === 'documentReference' ? '供应商访谈纪要.md' : '');

describe('被引用：每一处的位置和前后文', () => {
  it('引用所在的根块、小节和前后一句；引用前同一句太短时带上前一句，截掉的一侧加“…”', () => {
    const occurrence = readReferenceOccurrences(weekly, label).get('ref-1');
    expect(occurrence).toEqual({
      referenceId: 'ref-1',
      rootBlockId: 's1',
      context: { before: '…首选北辰材料，Delta Supply 作为加急备选。原话出处 ', hit: '供应商访谈纪要.md', after: '，以访谈为准。' },
    });
    expect(readReferenceSectionTitle(readWorkspaceReferenceRoots(weekly), 's1', '采购周报.md')).toBe('本周结论');
    // 文档标题不算一节。
    expect(readReferenceSectionTitle(readWorkspaceReferenceRoots(weekly), 'title', '采购周报.md')).toBeNull();
  });

  it('可能提及只找普通文字：代码、链接里的不算；同一块里按出现顺序编号', () => {
    const mentions = findTextMentions(weekly, '供应商访谈纪要', label);
    // 第二处是加粗的名字，后面的 .md 在另一个文字节点里，不算进这一处。
    expect(mentions.map(mention => [mention.rootBlockId, mention.ordinal, mention.context.hit])).toEqual([
      ['r1', 0, '供应商访谈纪要'],
      ['r1', 1, '供应商访谈纪要'],
    ]);
    expect(mentions[0].context).toEqual({ before: '上次的', hit: '供应商访谈纪要', after: '里说北辰交期偏长，供应商访谈纪要.md 要再看一遍。' });
  });

  it('英文名按词边界找，大小写不敏感，“名字.md”连扩展名一起；名字太短不找', () => {
    const doc: JsonValue = { type: 'doc', content: [paragraph('p', [text('See atlas notes, not Atlassian or MyAtlas. ATLAS.md is fine.')])] };
    expect(findTextMentions(doc, 'Atlas', label).map(mention => mention.context.hit)).toEqual(['atlas', 'ATLAS.md']);
    expect(readMentionPhrase('Atlas.md')).toBe('Atlas');
    expect(readMentionPhrase('AB.md')).toBeNull();
    expect(readMentionPhrase('周报.md')).toBe('周报');
    expect(readMentionPhrase('周.md')).toBeNull();
  });

  it('设为引用只换掉那一处，格式留在引用上，其余正文和别的提及不动；正文改过找不到时返回 null', () => {
    const linked = linkTextMention(weekly, { rootBlockId: 'r1', ordinal: 1, phrase: '供应商访谈纪要' }, { documentId: 'interview', referenceId: 'ref-new' });
    if (!linked) throw new Error('应当找到第二处提及');
    expect(linked).toEqual({ type: 'doc', content: (weekly as { content: JsonValue[] }).content.map(root => root === (weekly as { content: JsonValue[] }).content[4]
      ? paragraph('r1', [
        text('上次的供应商访谈纪要里说北辰交期偏长，'),
        { type: 'documentReference', attrs: { documentId: 'interview', referenceId: 'ref-new' }, marks: [{ type: 'bold' }] },
        text('.md 要再看一遍。'),
      ])
      : root) });
    expect(findTextMentions(linked, '供应商访谈纪要', label).map(mention => mention.ordinal)).toEqual([0]);
    expect(readReferenceOccurrences(linked, label).get('ref-new')?.rootBlockId).toBe('r1');
    expect(linkTextMention(weekly, { rootBlockId: 'r1', ordinal: 2, phrase: '供应商访谈纪要' }, { documentId: 'interview', referenceId: 'x' })).toBeNull();
    expect(linkTextMention(weekly, { rootBlockId: 'gone', ordinal: 0, phrase: '供应商访谈纪要' }, { documentId: 'interview', referenceId: 'x' })).toBeNull();
  });

  it('编辑器按根块 JSON 定位第几处提及，与列表的编号一致', () => {
    const r1 = (weekly as { content: JsonValue[] }).content[4];
    expect(locateTextMention(r1, '供应商访谈纪要', 0)).toMatchObject({ path: [0, 0], start: 3, end: 10 });
    expect(locateTextMention(r1, '供应商访谈纪要', 1)).toMatchObject({ path: [0, 1], start: 0, end: 7 });
    expect(locateTextMention(r1, '供应商访谈纪要', 2)).toBeNull();
  });
});

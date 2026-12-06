import { describe, expect, it } from 'vitest';
import type { JsonValue } from '@app/schemas';
import {
  readReferenceBlockLabel,
  readReferenceBlockRange,
  readReferenceOutline,
  readWorkspaceReferenceRoots,
  selectReferenceBlockDocument,
} from '../references';

type Block = readonly [id: string, level: number | null, text: string];
const root = ([id, level, text]: Block): JsonValue => ({
  type: 'rootBlock',
  attrs: { id },
  content: [level === null
    ? { type: 'baseBlock', content: text ? [{ type: 'text', text }] : [] }
    : { type: 'headingBlock', attrs: { level }, content: [{ type: 'text', text }] }],
});
const documentOf = (blocks: readonly Block[]): JsonValue => ({ type: 'doc', content: blocks.map(root) });

// 访谈纪要：标题 + 两个一级小节，第一节下有同名的“对比”子节，第二节下也有“对比”。
const interview: readonly Block[] = [
  ['title', 1, '供应商访谈纪要'],
  ['background', 2, '一、背景'],
  ['p1', null, '2026 年第四季度我们访谈了三家供应商，重点比较单价、交期与质量稳定性。'],
  ['compare-a', 3, '对比'],
  ['table', null, '供应商 单价 交期'],
  ['conclusion', 2, '二、结论'],
  ['compare-b', 3, '对比'],
  ['p2', null, '首选北辰材料'],
  ['appendix', 2, '附录'],
];
const roots = readWorkspaceReferenceRoots(documentOf(interview));
const idsOf = (blockId: string) => {
  const range = readReferenceBlockRange(roots, blockId);
  return range ? roots.slice(range.start, range.end).map(item => item.id) : null;
};

describe('段落与小节引用的范围', () => {
  it('一节从标题到下一个同级或更高标题之前，含下级小节；正文块只含自己', () => {
    expect(idsOf('background')).toEqual(['background', 'p1', 'compare-a', 'table']);
    expect(idsOf('compare-a')).toEqual(['compare-a', 'table']);
    expect(idsOf('appendix')).toEqual(['appendix']);
    expect(idsOf('p1')).toEqual(['p1']);
    expect(readReferenceBlockRange(roots, 'p1')?.kind).toBe('block');
    expect(idsOf('gone')).toBeNull();
  });

  it('范围按目标当前结构算：改标题文字、挪动段落、标题改成正文后都按新结构定位', () => {
    const edited = readWorkspaceReferenceRoots(documentOf([
      ['title', 1, '供应商访谈纪要'],
      ['background', 2, '一、项目背景'],
      ['compare-a', 3, '对比'],
      ['table', null, '供应商 单价 交期'],
      ['p1', null, '挪到对比下面的段落'],
      ['conclusion', null, '二、结论（已改成正文）'],
      ['appendix', 2, '附录'],
    ]));
    const range = readReferenceBlockRange(edited, 'background');
    expect(range && edited.slice(range.start, range.end).map(item => item.id)).toEqual(['background', 'compare-a', 'table', 'p1', 'conclusion']);
    expect(readReferenceBlockRange(edited, 'conclusion')).toEqual({ kind: 'block', start: 5, end: 6 });
  });
});

describe('引用标签', () => {
  it('标题用标题文字，正文用段首，文档标题本身只显示文档名', () => {
    expect(readReferenceBlockLabel(roots, 'background', '供应商访谈纪要.md')).toBe('一、背景');
    expect(readReferenceBlockLabel(roots, 'p1', '供应商访谈纪要.md')).toBe('2026 年第四季度我们访谈了三…');
    expect(readReferenceBlockLabel(roots, 'title', '供应商访谈纪要.md')).toBe('');
    expect(readReferenceBlockLabel(roots, 'gone', '供应商访谈纪要.md')).toBeNull();
  });

  it('同名小节带上级标题区分，不把文档标题算进层级', () => {
    expect(readReferenceBlockLabel(roots, 'compare-a', '供应商访谈纪要.md')).toBe('一、背景 › 对比');
    expect(readReferenceBlockLabel(roots, 'compare-b', '供应商访谈纪要.md')).toBe('二、结论 › 对比');
  });

  it('层级也相同时再加该节段首', () => {
    const repeated = readWorkspaceReferenceRoots(documentOf([
      ['week-1', 2, '周报'], ['a', 3, '问题'], ['a-body', null, '交期延误两天'],
      ['week-2', 2, '周报'], ['b', 3, '问题'], ['b-body', null, '样品色差'],
    ]));
    expect(readReferenceBlockLabel(repeated, 'a', null)).toBe('周报 › 问题（交期延误两天）');
    expect(readReferenceBlockLabel(repeated, 'b', null)).toBe('周报 › 问题（样品色差）');
  });
});

describe('@ 候选里的小节与悬停预览只显示的部分', () => {
  it('小节按出现顺序列出层级，去掉文档标题', () => {
    expect(readReferenceOutline(roots, '供应商访谈纪要.md').map(entry => [entry.blockId, entry.path.join(' › ')])).toEqual([
      ['background', '一、背景'],
      ['compare-a', '一、背景 › 对比'],
      ['conclusion', '二、结论'],
      ['compare-b', '二、结论 › 对比'],
      ['appendix', '附录'],
    ]);
  });

  it('预览正文只留这一节的根块，找不到时返回 null', () => {
    const selected = selectReferenceBlockDocument(documentOf(interview), 'conclusion');
    expect(readWorkspaceReferenceRoots(selected ?? { type: 'doc' }).map(item => item.id)).toEqual(['conclusion', 'compare-b', 'p2']);
    expect(selectReferenceBlockDocument(documentOf(interview), 'gone')).toBeNull();
  });
});

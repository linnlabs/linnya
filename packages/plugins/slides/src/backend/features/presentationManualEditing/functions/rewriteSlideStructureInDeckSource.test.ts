import { describe, expect, it } from 'vitest';
import { SlideMarkerIndex } from '@plugin/slides/shared';
import { typecheckCodegenSource } from '../../../sandbox/codegenTypecheck/typecheckCodegenSource.js';
import { insertBlankSlideIntoDeckSource } from './insertBlankSlideIntoDeckSource.js';
import { moveSlideInDeckSource } from './moveSlideInDeckSource.js';
import { rewriteSlideStructureInDeckSource } from './rewriteSlideStructureInDeckSource.js';

const source = `const first = createSlide({ slideKey: 'first' });
const title = createText({ editKey: 'title', content: 'First' });
first.add(title);

// Second page
const second = createSlide({ slideKey: 'second' });
second.add(createText('Second'));
compose({ title: 'Demo', slides: [first, second], manualEdits: {
  version: 2, slides: [{ slideKey: 'first', targets: [{ kind: 'text', editKey: 'title', content: 'Edited' }] }]
} });`;

describe('page source lifecycle', () => {
  it.each(['\n', '\r\n'])('首尾和中间页往返不改变手写空行、注释和数组格式（换行 %j）', newline => {
    const original = `// 文件头
const a = createSlide(); // 行尾注释


// 第二页
const b = createSlide();
b.add(createText('B')); /* 这一段
跨行结束 */


/* 最后一页 */
const c = createSlide();

// 静态页序
const slides = [
  a,  /* 备注, 保留 */ b,

  // 最后一项
  c,
];
compose({ title: 'Demo', slides });`.replaceAll('\n', newline);
    const remove = (text: string, index: number) =>
      rewriteSlideStructureInDeckSource(text, { op: 'delete_slide', index, slideCount: 4 });
    for (const index of [0, 1, 2, 3]) {
      const inserted = insertBlankSlideIntoDeckSource(original, { index, slideCount: 3, backgroundColor: '#FFFFFF' });
      expect(inserted.source).toContain(`background: { color: "#FFFFFF" } });${newline}`);
      expect(remove(inserted.source, index)).toBe(original);
    }
    for (const index of [0, 1, 2]) {
      const copied = rewriteSlideStructureInDeckSource(original, { op: 'duplicate_slide', index, slideCount: 3 });
      expect(copied).toContain(`copiedSlide1.slideKey = "copied-slide-1";${newline}}${newline}`);
      expect(remove(copied, index + 1)).toBe(original);
      const destination = (index + 1) % 3;
      const moved = moveSlideInDeckSource(original, 3, index, destination);
      expect(moveSlideInDeckSource(moved, 3, destination, index)).toBe(original);
    }
    // 移动副本跨过手写的分隔符后再删，不能误删相邻页的注释。
    const copy = rewriteSlideStructureInDeckSource(original, { op: 'duplicate_slide', index: 1, slideCount: 3 });
    const moved = moveSlideInDeckSource(copy, 4, 2, 3);
    expect(typecheckCodegenSource(moved).ok).toBe(true);
    expect(remove(moved, 3)).toBe(original);
  });

  it('直接删除手写页只移除真正的数组逗号，保留分隔符中的注释和空行', () => {
    const pages = `const a = createSlide();
const b = createSlide();
compose({ title: 'Demo', slides: [a /* 注释, 不是分隔符 */, // 页间

  b,] });`;
    for (const index of [0, 1]) {
      const deleted = rewriteSlideStructureInDeckSource(pages, { op: 'delete_slide', index, slideCount: 2 });
      expect(deleted).toContain(' /* 注释, 不是分隔符 */ // 页间\n\n  ');
      expect(typecheckCodegenSource(deleted).ok).toBe(true);
    }
  });

  it('copies page-local declarations in an independent scope and copies manual values', () => {
    const copy = rewriteSlideStructureInDeckSource(source, { op: 'duplicate_slide', index: 0, slideCount: 2 });
    expect(typecheckCodegenSource(copy).ok).toBe(true);
    expect(copy).toContain('slides: [first, copiedSlide1, second]');
    expect(copy).toContain('"slideKey": "copied-slide-1"');
    expect(SlideMarkerIndex.build(copy).listSlides()).toHaveLength(3);
    const deleted = rewriteSlideStructureInDeckSource(copy, { op: 'delete_slide', index: 0, slideCount: 3 });
    expect(typecheckCodegenSource(deleted).ok).toBe(true);
    expect(deleted).not.toContain('"slideKey": "first"');
    expect(deleted).toContain('// Second page');
    expect(deleted).toContain('const title = createText');
    const copiedAgain = rewriteSlideStructureInDeckSource(deleted, { op: 'duplicate_slide', index: 0, slideCount: 2 });
    expect(typecheckCodegenSource(copiedAgain).ok).toBe(true);
    expect(copiedAgain).toContain('slides: [copiedSlide1, copiedSlide2, second]');
  });

  it('supports named lists, reordered pages, and retains at least one page', () => {
    const named = source.replace("compose({ title: 'Demo', slides: [first, second],", "const pages = [first, second];\ncompose({ title: 'Demo', slides: pages,");
    expect(typecheckCodegenSource(rewriteSlideStructureInDeckSource(named, { op: 'duplicate_slide', index: 1, slideCount: 2 })).ok).toBe(true);
    expect(() => rewriteSlideStructureInDeckSource('const a = createSlide();\ncompose({title:"X",slides:[a]});', { op: 'delete_slide', index: 0, slideCount: 1 })).toThrow('至少需要保留');
    const reordered = source.replace('slides: [first, second]', 'slides: [second, first]');
    expect(SlideMarkerIndex.build(reordered).sliceSlide(1)).toContain('const second');
    const deleted = rewriteSlideStructureInDeckSource(reordered, { op: 'delete_slide', index: 0, slideCount: 2 });
    expect(deleted).toContain('slides: [first]');
    expect(deleted).not.toContain('const second');
    expect(typecheckCodegenSource(deleted).ok).toBe(true);
  });
  it('rejects dynamic slide identities instead of silently dropping manual values from a copy', () => {
    expect(() => rewriteSlideStructureInDeckSource(source.replace("slideKey: 'first'", "slideKey: ['first'].join('')"), { op: 'duplicate_slide', index: 0, slideCount: 2 })).toThrow('slideKey');
    expect(() => rewriteSlideStructureInDeckSource(source.replace("{ slideKey: 'first' }", "{ ...{ slideKey: 'first' } }"), { op: 'duplicate_slide', index: 0, slideCount: 2 })).toThrow('动态字段');
  });

});

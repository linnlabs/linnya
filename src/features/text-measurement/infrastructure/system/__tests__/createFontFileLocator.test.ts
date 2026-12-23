import { afterEach, expect, it } from 'vitest';
import {
  configureDefaultFontResolutionService,
  resetDefaultFontResolutionService,
  type FontMetadata,
} from '../../../../font-resolution/index.js';
import { createFontFileLocator } from '../createFontFileLocator.js';

const LATIN = new Uint32Array([0x20, 0x7e]);
const CJK_BIT_59 = [3, 1 << 27, 0, 0] as const;

const FONTS: readonly FontMetadata[] = [
  font({ family: 'Fixture Sans', postscriptName: 'FixtureSans', filePath: '/fonts/sans.ttf' }),
  font({
    family: 'Fixture CJK', postscriptName: 'FixtureCJK', filePath: '/fonts/cjk.ttf',
    unicodeRanges: CJK_BIT_59, glyphCoverage: new Uint32Array([...LATIN, 0x4e2d, 0x4e2d]),
  }),
  // 字体集合：同一个文件里两个字面，只能靠 faceIndex 区分。
  font({ family: 'Fixture Collection', postscriptName: 'FixtureCollection-Regular', filePath: '/fonts/all.ttc' }),
  font({
    family: 'Fixture Collection', postscriptName: 'FixtureCollection-Bold', filePath: '/fonts/all.ttc',
    faceIndex: 1, bold: true,
  }),
];

afterEach(resetDefaultFontResolutionService);

it('混合文本选到能覆盖全部文字的字体，而不是只覆盖一部分的请求字体', () => {
  installCatalog(true);
  expect(locate('Fixture Sans', 'A中')).toEqual({
    filePath: '/fonts/cjk.ttf', faceIndex: 0, postscriptName: 'FixtureCJK',
  });
});

it('字体集合按字重给出对应字面的序号', () => {
  installCatalog(true);
  expect(locate('Fixture Collection', 'A', true)).toEqual({
    filePath: '/fonts/all.ttc', faceIndex: 1, postscriptName: 'FixtureCollection-Bold',
  });
});

it('没有字体能覆盖全部文字时不给文件，由调用方改用估算', () => {
  installCatalog(true);
  expect(locate('Fixture Sans', 'A文')).toBeUndefined();
});

it('系统字体目录还没就绪时不给文件', () => {
  installCatalog(false);
  expect(locate('Fixture Sans', 'A')).toBeUndefined();
});

function locate(family: string, text: string, bold = false) {
  return createFontFileLocator().locate({ family, text, bold, italic: false, script: 'latin' });
}

function installCatalog(ready: boolean): void {
  configureDefaultFontResolutionService({
    catalog: {
      isReady: () => ready,
      findByFamily: family => FONTS.filter(item => item.family === family),
      candidatesForScript: () => FONTS,
    },
  });
}

function font(overrides: Partial<FontMetadata>): FontMetadata {
  return {
    family: 'Fixture', subfamily: 'Regular', postscriptName: 'Fixture', filePath: '/fonts/fixture.ttf', faceIndex: 0,
    panose: [2, 11, 5, 3, 2, 2, 3, 2, 2, 4], unicodeRanges: [3, 0, 0, 0], glyphCoverage: LATIN,
    isFixedPitch: false, avgCharWidth: 0.5, winAscent: 0.8, winDescent: 0.2,
    typoAscent: 0.75, typoDescent: -0.25, typoLineGap: 0, useTypoMetrics: true, bold: false, italic: false,
    ...overrides,
  };
}

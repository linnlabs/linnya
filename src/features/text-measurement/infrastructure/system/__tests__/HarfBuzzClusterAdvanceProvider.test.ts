import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createRequire } from 'node:module';
import { openSync } from 'fontkit';
import type { FontKitFont } from 'fontkit';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { pointsToInches } from '../../../index.js';
import type {
  FontFileLocator,
  NormalizedClusterAdvanceRequest,
  ResolvedFontFile,
} from '../../../index.js';
import { parseFontMetadata } from '../../../../font-resolution/functions/parseFontMetadata.js';
import { readAdvanceFont } from '../readAdvanceFont.js';
import { HarfBuzzClusterAdvanceProvider } from '../HarfBuzzClusterAdvanceProvider.js';
import {
  ensureHarfBuzzModule,
  getReadyHarfBuzzModule,
  resetHarfBuzzModuleForTests,
} from '../harfbuzzModule.js';

const requireFromRepo = createRequire(`${process.cwd()}/scripts/harfbuzz-test-font.mjs`);
const DETERMINISTIC_TEST_FONT = 'katex/dist/fonts/KaTeX_Main-Regular.ttf';
const GOLDEN_ADVANCES = [0.051, 0.046333, 0.041667, 0.125] as const;
const SURROGATE_CLUSTER_GOLDEN_ADVANCES = [0.125, 0.041667, 0.118, 0.120333] as const;
const sourceFontPath = requireFromRepo.resolve(DETERMINISTIC_TEST_FONT);

describe('HarfBuzzClusterAdvanceProvider', () => {
  let tempDir: string;
  let tempFontPath: string;
  let resolvedFont: ResolvedFontFile;

  beforeAll(async () => {
    await ensureHarfBuzzModule();
    tempDir = mkdtempSync(join(tmpdir(), 'linnya-harfbuzz-font-'));
    tempFontPath = join(tempDir, basename(sourceFontPath));
    copyFileSync(sourceFontPath, tempFontPath);
    const metadata = parseFontMetadata(tempFontPath);
    if (metadata == null) {
      throw new Error(`Unable to parse temporary test font: ${tempFontPath}`);
    }
    resolvedFont = {
      filePath: tempFontPath,
      faceIndex: metadata.faceIndex,
      postscriptName: metadata.postscriptName,
    };
    expect(resolvedFont.postscriptName).toBe('KaTeX_Main-Regular');
  });

  afterAll(() => {
    resetHarfBuzzModuleForTests();
    if (tempDir != null) {
      rmSync(tempDir, { recursive: true, force: true });
    }
    if (tempFontPath != null && existsSync(tempFontPath)) {
      throw new Error(`Temporary HarfBuzz test font was not removed: ${tempFontPath}`);
    }
  });

  it('measures a single ASCII cluster from the font hmtx advance', () => {
    const provider = createProvider(resolvedFont);
    const request = createRequest(['A']);

    const result = provider.measureClusterAdvancesWithSource(request);

    expect(result.source).toBe('harfbuzz');
    expect(result.advances).toHaveLength(1);
    expect(result.advances[0]).toBeCloseTo(measureSingleGlyphAdvance('A', tempFontPath, 12), 6);
  });

  it('matches the committed golden advances for a deterministic dependency font', () => {
    const provider = createProvider(resolvedFont);
    const request = createRequest(['f', 'i', ' ', 'A']);

    const first = provider.measureClusterAdvancesWithSource(request);
    const second = provider.measureClusterAdvancesWithSource(request);

    expect(first.source).toBe('harfbuzz');
    expect(first.advances).toHaveLength(request.clusters.length);
    expect(first.advances).toEqual([...GOLDEN_ADVANCES]);
    expect(JSON.stringify(second.advances)).toBe(JSON.stringify(first.advances));
  });

  it('keeps UTF-16 cluster offsets stable for surrogate-pair clusters', () => {
    const provider = createProvider(resolvedFont);
    const request = createRequest(['A', '😀', 'B', 'C']);

    const result = provider.measureClusterAdvancesWithSource(request);

    expect(result.source).toBe('harfbuzz');
    expect(result.advances).toEqual([...SURROGATE_CLUSTER_GOLDEN_ADVANCES]);
  });

  it('applies letter spacing with the existing cluster contract', () => {
    const provider = createProvider(resolvedFont);
    const base = provider.measureClusterAdvancesWithSource(createRequest(['A', 'B'], 0));
    const spaced = provider.measureClusterAdvancesWithSource(createRequest(['A', 'B'], 2));

    expect(spaced.source).toBe('harfbuzz');
    expect(spaced.advances[0]).toBeCloseTo(base.advances[0] ?? 0, 6);
    expect((spaced.advances[1] ?? 0) - (base.advances[1] ?? 0)).toBeCloseTo(pointsToInches(2), 6);
  });

  it('reuses unrounded shaping across large and fractional font sizes and spacing changes', () => {
    const provider = createProvider(resolvedFont);
    const original = provider.measureClusterAdvancesWithSource(createRequest(['A', 'B', 'C']));
    expect(original.fontUnits).toBeDefined();
    for (const fontSizePt of [1, 1.25, 14, 18.5, 48, 96, 400]) {
      for (const letterSpacingPt of [0, 0.75, 2]) {
        const request = createRequest(['A', 'B', 'C'], letterSpacingPt);
        request.style.fontSizePt = fontSizePt;
        const result = provider.measureClusterAdvancesWithSource(request);
        expect(result.fontUnits).toBe(original.fontUnits);
        expect(result.advances).toEqual(createProvider(resolvedFont).measureClusterAdvances(request));
        expect(result.advances[0]).toBe(measureSingleGlyphAdvance('A', tempFontPath, fontSizePt));
      }
    }
    const changed = provider.measureClusterAdvancesWithSource(createRequest(['A', 'B', 'D']));
    expect(changed.fontUnits).not.toBe(original.fontUnits);
  });

  it('falls back truthfully when the font locator misses', () => {
    const provider = new HarfBuzzClusterAdvanceProvider({
      fontFileLocator: {
        locate: () => undefined,
      },
    });

    const result = provider.measureClusterAdvancesWithSource(createRequest(['A', 'B']));

    expect(result.source).toBe('heuristic');
    expect(result.fontUnits).toBeUndefined();
    expect(result.advances).toHaveLength(2);
    expect(result.advances.every((advance) => advance > 0)).toBe(true);
  });

  it('静态集合保留两个字面的原始横向字宽，定位表存在时完整交付', () => {
    // 用确定性的真实字库构造两个共享表的字面，不依赖测试机的系统字体。
    const sfnt = readFileSync(tempFontPath);
    const tableCount = sfnt.readUInt16BE(4);
    const directorySize = 12 + 16 * tableCount;
    const headerSize = 20 + directorySize;
    const collection = Buffer.alloc(headerSize + sfnt.length);
    collection.write('ttcf');
    collection.writeUInt32BE(0x00010000, 4);
    collection.writeUInt32BE(2, 8);
    collection.writeUInt32BE(20, 12);
    collection.writeUInt32BE(headerSize, 16);
    for (let i = 0; i < tableCount; i++) {
      const field = 12 + 16 * i + 8;
      sfnt.writeUInt32BE(sfnt.readUInt32BE(field) + headerSize, field);
    }
    sfnt.copy(collection, 20, 0, directorySize);
    sfnt.copy(collection, headerSize);
    const filePath = join(tempDir, 'two-faces.ttc');
    writeFileSync(filePath, collection);
    expect(readAdvanceFont(filePath).byteLength).toBeLessThan(collection.byteLength);
    for (const faceIndex of [0, 1]) {
      const provider = createProvider({ ...resolvedFont, filePath, faceIndex });
      const result = provider.measureClusterAdvancesWithSource(createRequest(['f', 'i', ' ', 'A']));
      expect(result.source).toBe('harfbuzz');
      expect(result.advances).toEqual([...GOLDEN_ADVANCES]);
    }
    // 只要第二个字面需要完整输入，整个集合都必须保留，不能改变共享 Blob 的索引。
    collection.write('GPOS', headerSize + 12);
    writeFileSync(filePath, collection);
    expect(Buffer.from(readAdvanceFont(filePath)).equals(collection)).toBe(true);
  });

  it('reuses a single HarfBuzz Buffer across shaping calls and shares one Blob per font file path', () => {
    const harfbuzz = ensureHarfBuzzReadyForSpy();
    const resetSpy = vi.spyOn(harfbuzz.Buffer.prototype, 'reset');
    const sharedCopyPath = join(tempDir, 'shared-blob-copy.ttf');
    copyFileSync(tempFontPath, sharedCopyPath);
    try {
      let requestedFaceIndex = 0;
      const provider = new HarfBuzzClusterAdvanceProvider({
        fontFileLocator: {
          locate: () => ({
            ...resolvedFont,
            filePath: sharedCopyPath,
            faceIndex: requestedFaceIndex,
            postscriptName: `${resolvedFont.postscriptName}#${requestedFaceIndex}`,
          }),
        },
      });

      const first = provider.measureClusterAdvancesWithSource(createRequest(['f', 'i', ' ', 'A']));
      const second = provider.measureClusterAdvancesWithSource(createRequest(['A', 'B', 'C']));
      // 删除磁盘副本后切到同文件另一 faceIndex：若按 filePath 共享 Blob，不会再次 readFileSync 触发 ENOENT。
      rmSync(sharedCopyPath, { force: true });
      requestedFaceIndex = 1;
      const third = provider.measureClusterAdvancesWithSource(createRequest(['A', '😀', 'B', 'C']));

      expect(first.advances).toEqual([...GOLDEN_ADVANCES]);
      expect(second.source).toBe('harfbuzz');
      expect(third.source).toBe('harfbuzz');
      expect(resetSpy).toHaveBeenCalledTimes(6);
      expect(new Set(resetSpy.mock.instances).size).toBe(1);
    } finally {
      resetSpy.mockRestore();
      rmSync(sharedCopyPath, { force: true });
    }
  });
});

function ensureHarfBuzzReadyForSpy() {
  return getReadyHarfBuzzModule();
}

function createProvider(resolvedFont: ResolvedFontFile): HarfBuzzClusterAdvanceProvider {
  const locator: FontFileLocator = {
    locate: () => resolvedFont,
  };
  return new HarfBuzzClusterAdvanceProvider({ fontFileLocator: locator });
}

function createRequest(
  clusters: readonly string[],
  letterSpacingPt = 0,
): NormalizedClusterAdvanceRequest {
  return {
    clusters,
    style: {
      fontFamily: 'Fixture Sans',
      fontSizePt: 12,
      lineHeightMultiplier: 1.2,
      bold: false,
      italic: false,
      letterSpacingPt,
    },
    sourceKind: 'generated',
  };
}

function measureSingleGlyphAdvance(text: string, fontPath: string, fontSizePt: number): number {
  const opened = openSync(fontPath);
  if (isFontCollection(opened)) {
    throw new Error('HarfBuzz provider test expects a single-face font.');
  }
  const codePoint = text.codePointAt(0);
  if (codePoint == null) {
    throw new Error('Cannot measure empty glyph.');
  }
  const glyph = opened.glyphForCodePoint(codePoint);
  return Number(((glyph.advanceWidth / opened.unitsPerEm) * pointsToInches(fontSizePt)).toFixed(6));
}

function isFontCollection(opened: FontKitFont | { readonly fonts: readonly FontKitFont[] }): opened is { readonly fonts: readonly FontKitFont[] } {
  return 'fonts' in opened;
}

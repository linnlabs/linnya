import { isRecord } from '@linnya/foundation';
import type { FontFileIdentity } from '../definitions/coldFontScan.js';
import type { FontMetadata } from '../definitions/types.js';

export interface FontCatalogCacheEntry extends FontFileIdentity {
  readonly fonts: readonly FontMetadata[];
}

const CACHE_VERSION = 6;
type Coverage = FontMetadata['glyphCodePointRanges'];

/** 先按段数分组，再逐项比较，避免依赖不精确的哈希或为每个字面生成长字符串。 */
export function createCoveragePool(): (font: FontMetadata) => FontMetadata {
  const groups = new Map<number, Coverage[]>();
  return font => {
    const ranges = font.glyphCodePointRanges;
    const group = groups.get(ranges.length);
    if (!group) {
      groups.set(ranges.length, [ranges]);
      return font;
    }
    for (const shared of group) {
      if (shared === ranges) return font;
      if (shared.every(([start, end], i) => ranges[i]?.[0] === start && ranges[i]?.[1] === end)) {
        return { ...font, glyphCodePointRanges: shared };
      }
    }
    group.push(ranges);
    return font;
  };
}

/**
 * 两份不同的 CJK 覆盖表也会有大量相同的小区间。发布目录前仅遍历每份表一次，
 * 共享只读数对，不改写解析器的输入，也不让临时索引跟随目录常驻。
 */
export function collectCatalogFonts(entries: Iterable<FontCatalogCacheEntry>): FontMetadata[] {
  const tables = new Map<Coverage, Coverage>();
  const intervals = new Map<number, Coverage[number]>();
  const fonts: FontMetadata[] = [];
  for (const entry of entries) {
    for (const font of entry.fonts) {
      const source = font.glyphCodePointRanges;
      let ranges = tables.get(source);
      if (!ranges) {
        ranges = source.map(range => {
          // 两个 Unicode 码点各占 21 位。用乘法保留完整 42 位，位运算会截断高位。
          const key = range[0] * 0x200000 + range[1];
          const shared = intervals.get(key);
          if (shared) return shared;
          intervals.set(key, range);
          return range;
        });
        tables.set(source, ranges);
      }
      fonts.push({ ...font, glyphCodePointRanges: ranges });
    }
  }
  return fonts;
}

export function serializeCacheFile(entries: readonly FontCatalogCacheEntry[]): string {
  // 扫描时已经按内容合并，落盘只需按同一对象分配索引。文件删除后不会残留孤立区间。
  const indices = new Map<Coverage, number>();
  const files = entries.map(entry => ({
    ...entry,
    fonts: entry.fonts.map(({ glyphCodePointRanges, ...font }) => {
      const coverageIndex = indices.get(glyphCodePointRanges) ?? indices.size;
      indices.set(glyphCodePointRanges, coverageIndex);
      return { ...font, coverageIndex };
    }),
  }));
  return JSON.stringify({ version: CACHE_VERSION, coverage: [...indices.keys()], entries: files });
}

export function parseCacheFile(raw: string): {
  readonly entries: Map<string, FontCatalogCacheEntry>;
  readonly valid: boolean;
} {
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed) || parsed.version !== CACHE_VERSION || !Array.isArray(parsed.entries) || !Array.isArray(parsed.coverage)) {
    return { entries: new Map(), valid: false };
  }

  const coverage = parsed.coverage.map(readCodePointRanges);
  const entries = new Map<string, FontCatalogCacheEntry>();
  let allValid = true;
  for (const value of parsed.entries) {
    const entry = parseCacheEntry(value, coverage);
    if (entry != null) {
      entries.set(entry.filePath, entry);
    } else {
      allValid = false;
    }
  }
  return { entries, valid: allValid };
}

function parseCacheEntry(value: unknown, coverage: readonly (Coverage | null)[]): FontCatalogCacheEntry | null {
  if (!isRecord(value)) {
    return null;
  }

  const filePath = value.filePath;
  const size = value.size;
  const mtimeMs = value.mtimeMs;
  const fonts = value.fonts;
  if (typeof filePath !== 'string' || typeof size !== 'number' || typeof mtimeMs !== 'number' || !Array.isArray(fonts)) {
    return null;
  }

  const parsedFonts: FontMetadata[] = [];
  for (const fontValue of fonts) {
    const font = parseCachedFontMetadata(fontValue, coverage);
    if (font == null) {
      return null;
    }
    parsedFonts.push(font);
  }

  return {
    filePath,
    size,
    mtimeMs,
    fonts: parsedFonts,
  };
}

function parseCachedFontMetadata(value: unknown, coverage: readonly (Coverage | null)[]): FontMetadata | null {
  if (!isRecord(value)) {
    return null;
  }

  const panose = readNumberArray(value.panose);
  const unicodeRanges = readNumberTuple4(value.unicodeRanges);
  const glyphCodePointRanges = typeof value.coverageIndex === 'number' ? coverage[value.coverageIndex] : null;
  const codePageRanges = readOptionalNumberTuple2(value.codePageRanges);
  if (
    typeof value.family !== 'string'
    || typeof value.subfamily !== 'string'
    || typeof value.postscriptName !== 'string'
    || typeof value.filePath !== 'string'
    || typeof value.faceIndex !== 'number'
    || panose == null
    || unicodeRanges == null
    || glyphCodePointRanges == null
    || codePageRanges === null
    || typeof value.isFixedPitch !== 'boolean'
    || typeof value.avgCharWidth !== 'number'
    || typeof value.winAscent !== 'number'
    || typeof value.winDescent !== 'number'
    || typeof value.typoAscent !== 'number'
    || typeof value.typoDescent !== 'number'
    || typeof value.typoLineGap !== 'number'
    || typeof value.useTypoMetrics !== 'boolean'
    || typeof value.bold !== 'boolean'
    || typeof value.italic !== 'boolean'
  ) {
    return null;
  }

  const xHeight = readOptionalNumber(value.xHeight);
  const capHeight = readOptionalNumber(value.capHeight);
  const faceFingerprint = readOptionalString(value.faceFingerprint);
  if (xHeight === null || capHeight === null || faceFingerprint === null) {
    return null;
  }

  return {
    family: value.family,
    subfamily: value.subfamily,
    postscriptName: value.postscriptName,
    filePath: value.filePath,
    faceIndex: value.faceIndex,
    faceFingerprint,
    panose,
    unicodeRanges,
    glyphCodePointRanges,
    codePageRanges,
    isFixedPitch: value.isFixedPitch,
    avgCharWidth: value.avgCharWidth,
    xHeight,
    capHeight,
    winAscent: value.winAscent,
    winDescent: value.winDescent,
    typoAscent: value.typoAscent,
    typoDescent: value.typoDescent,
    typoLineGap: value.typoLineGap,
    useTypoMetrics: value.useTypoMetrics,
    bold: value.bold,
    italic: value.italic,
  };
}

function readOptionalString(value: unknown): string | undefined | null {
  if (value === undefined) {
    return undefined;
  }
  return typeof value === 'string' ? value : null;
}

function readNumberArray(value: unknown): readonly number[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  for (let i = 0; i < value.length; i += 1) {
    if (typeof value[i] !== 'number') {
      return null;
    }
  }
  return value;
}

function readNumberTuple4(value: unknown): readonly [number, number, number, number] | null {
  if (!Array.isArray(value) || value.length !== 4) {
    return null;
  }
  const first: unknown = value[0];
  const second: unknown = value[1];
  const third: unknown = value[2];
  const fourth: unknown = value[3];
  if (
    typeof first !== 'number'
    || typeof second !== 'number'
    || typeof third !== 'number'
    || typeof fourth !== 'number'
  ) {
    return null;
  }
  return [first, second, third, fourth];
}

function readCodePointRanges(value: unknown): Coverage | null {
  return isCoverage(value) ? value : null;
}

function isCoverage(value: unknown): value is Coverage {
  if (!Array.isArray(value)) return false;
  const len = value.length;
  let previousEnd = -1;
  for (let i = 0; i < len; i += 1) {
    const item: unknown = value[i];
    if (!Array.isArray(item) || item.length !== 2) return false;
    const start: unknown = item[0];
    const end: unknown = item[1];
    if (
      typeof start !== 'number'
      || typeof end !== 'number'
      || !Number.isInteger(start)
      || !Number.isInteger(end)
      || start < 0
      || end > 0x10FFFF
      || start > end
      || start <= previousEnd
    ) {
      return false;
    }
    previousEnd = end;
  }
  return true;
}

function readOptionalNumberTuple2(value: unknown): readonly [number, number] | undefined | null {
  if (value == null) {
    return undefined;
  }
  const numbers = readNumberArray(value);
  if (numbers == null || numbers.length !== 2) {
    return null;
  }
  const [first, second] = numbers;
  if (first == null || second == null) {
    return null;
  }
  return [first, second];
}

function readOptionalNumber(value: unknown): number | undefined | null {
  if (value == null) {
    return undefined;
  }
  return typeof value === 'number' ? value : null;
}

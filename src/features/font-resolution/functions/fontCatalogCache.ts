import { isRecord } from '@linnya/foundation';
import type { FontFileIdentity } from '../definitions/coldFontScan.js';
import type { FontMetadata } from '../definitions/types.js';

export interface FontCatalogCacheEntry extends FontFileIdentity {
  readonly fonts: readonly FontMetadata[];
}

const CACHE_VERSION = 7;
type Coverage = FontMetadata['glyphCodePointRanges'];

/** 在扫描期间汇集相同的闭区间和整张表，索引只由本次扫描持有。 */
export function createCoveragePool(): (font: FontMetadata) => FontMetadata {
  const groups = new Map<number, Coverage[]>();
  const intervals = new Map<number, Coverage[number]>();
  return font => {
    const ranges = font.glyphCodePointRanges;
    const group = groups.get(ranges.length) ?? [];
    const shared = group.find(table => table === ranges || table.every(
      ([start, end], i) => ranges[i]?.[0] === start && ranges[i]?.[1] === end,
    ));
    if (shared) return { ...font, glyphCodePointRanges: shared };

    const table = ranges.map(range => {
      // 两个 Unicode 码点各占 21 位。用乘法保留完整 42 位，位运算会截断高位。
      const key = range[0] * 0x200000 + range[1];
      const existing = intervals.get(key);
      if (existing) return existing;
      intervals.set(key, range);
      return range;
    });
    group.push(table);
    groups.set(ranges.length, group);
    return { ...font, glyphCodePointRanges: table };
  };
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
  // 不同 CJK 字体的整张覆盖表不同，却常共享成千上万个小区间。
  const intervals: number[] = [];
  const ids = new Map<Coverage[number], number>();
  const coverage = Array.from(indices.keys(), table => table.map(range => {
    const existing = ids.get(range);
    if (existing !== undefined) return existing;
    const id = ids.size;
    ids.set(range, id);
    intervals.push(range[0], range[1]);
    return id;
  }));
  return JSON.stringify({ version: CACHE_VERSION, intervals, coverage, entries: files });
}

export function parseCacheFile(raw: string): {
  readonly entries: Map<string, FontCatalogCacheEntry>;
  readonly valid: boolean;
} {
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed) || parsed.version !== CACHE_VERSION || !Array.isArray(parsed.entries) || !Array.isArray(parsed.coverage)) {
    return { entries: new Map(), valid: false };
  }

  const intervals = readNumberArray(parsed.intervals);
  if (!intervals || intervals.length % 2 !== 0) return { entries: new Map(), valid: false };
  const pairs: Array<Coverage[number] | undefined> = [];
  const coverage = parsed.coverage.map((row: unknown) => readCoverage(row, intervals, pairs));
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

function readCoverage(
  value: unknown,
  intervals: readonly number[],
  pairs: Array<Coverage[number] | undefined>,
): Coverage | null {
  const indices = readNumberArray(value);
  if (!indices) return null;
  // 只为被引用的区间创建数对。同一表要保持码点严格递增，损坏时只重扫引用这张表的文件。
  const table = new Array<Coverage[number]>(indices.length);
  let previousEnd = -1;
  for (let i = 0; i < indices.length; i++) {
    const id = indices[i];
    if (!Number.isInteger(id) || id < 0 || id >= intervals.length / 2) return null;
    const start = intervals[id * 2];
    const end = intervals[id * 2 + 1];
    if (!Number.isInteger(start) || !Number.isInteger(end)
      || start <= previousEnd || end < start || end > 0x10FFFF) return null;
    table[i] = pairs[id] ??= [start, end];
    previousEnd = end;
  }
  return table;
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

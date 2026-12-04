import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import type { FontMetadata, ScriptClass } from '../definitions/types.js';
import {
  FontCatalogUnavailableError,
  type FontCatalogState,
} from '../definitions/fontCatalogQuery.js';
import { readFontFileMetadata } from '../functions/parseFontMetadata.js';
import {
  hasScriptCoverage,
  isPublicFontFamily,
} from '../functions/scriptCoverage.js';
import { isRecord } from '@linnya/foundation';

export interface FontCatalogOptions {
  scanRoots?: readonly string[];
  /** 由装配点传入 app userData 下路径；这里只保存字体 metadata，不保存字体文件本体。 */
  cacheFilePath: string;
  parseFontFileMetadata?: (filePath: string) => readonly FontMetadata[] | Promise<readonly FontMetadata[]>;
}

interface FontFileIdentity {
  filePath: string;
  size: number;
  mtimeMs: number;
}

interface FontCatalogCacheEntry extends FontFileIdentity {
  fonts: readonly FontMetadata[];
}

// v5 按 weight class 识别 Semibold；旧缓存会把 PingFang 的全部字重误归为 regular。
const CACHE_VERSION = 5;
const FONT_FILE_EXTENSIONS = new Set(['.ttf', '.otf', '.ttc']);
const STAT_CONCURRENCY = 32;

interface ReadCacheResult {
  readonly entries: Map<string, FontCatalogCacheEntry>;
  readonly isFreshCompactCache: boolean;
}

export class FontCatalog {
  private readonly scanRoots: readonly string[];
  private readonly cacheFilePath: string;
  private readonly parseFontFileMetadata: NonNullable<FontCatalogOptions['parseFontFileMetadata']>;
  private fonts: FontMetadata[] = [];
  private fontsByFamily = new Map<string, FontMetadata[]>();
  private state: FontCatalogState = 'idle';
  private activeScan: Promise<void> | null = null;

  constructor(options: FontCatalogOptions) {
    this.scanRoots = options.scanRoots ?? defaultScanRoots();
    this.cacheFilePath = options.cacheFilePath;
    this.parseFontFileMetadata = options.parseFontFileMetadata ?? readFontFileMetadata;
  }

  scan(): Promise<void> {
    if (this.isDisposed()) {
      return Promise.reject(new FontCatalogUnavailableError());
    }
    if (this.state === 'scanning' && this.activeScan) {
      return this.activeScan;
    }

    this.state = 'scanning';
    const activeScan = this.performScan();
    this.activeScan = activeScan;
    return activeScan;
  }

  private async performScan(): Promise<void> {
    try {
      await this.buildCatalog();
      if (!this.isDisposed()) this.state = 'ready';
    } catch (error) {
      if (!this.isDisposed()) this.state = 'failed';
      throw error;
    }
  }

  async dispose(): Promise<void> {
    this.state = 'disposed';
    // 不再开启下一份字体 I/O；当前文件先自然完成，避免退出后后台扫描继续占住 Node。
    // 扫描失败由 scan 的调用方接纳；释放只等待该任务收口，不重报此前的目录错误。
    await this.activeScan?.catch(() => undefined);
  }

  private isDisposed(): boolean {
    return this.state === 'disposed';
  }

  private async buildCatalog(): Promise<void> {
    const cache = await this.readCache();
    const cachedEntries = cache.entries;
    const nextEntries = new Map<string, FontCatalogCacheEntry>();
    const nextFonts: FontMetadata[] = [];
    const fontFiles = await this.collectFontFiles();
    let cacheDirty = !cache.isFreshCompactCache;

    // 批量并发读取文件 stat 元信息，避免数百个字体文件串行等待 I/O；
    // 真正需要解析的未命中字体仍按序执行，确保 dispose() 能在当前文件后立刻止步。
    const identities: Array<FontFileIdentity | null> = new Array(fontFiles.length);
    for (let offset = 0; offset < fontFiles.length; offset += STAT_CONCURRENCY) {
      if (this.isDisposed()) return;
      const slice = fontFiles.slice(offset, offset + STAT_CONCURRENCY);
      const resolved = await Promise.all(slice.map((filePath) => readFontFileIdentity(filePath)));
      for (let i = 0; i < resolved.length; i += 1) {
        identities[offset + i] = resolved[i] ?? null;
      }
    }

    for (let index = 0; index < fontFiles.length; index += 1) {
      if (this.isDisposed()) return;
      const filePath = fontFiles[index];
      const identity = identities[index];
      if (filePath == null || identity == null) {
        continue;
      }

      const cachedEntry = cachedEntries.get(filePath);
      let entry: FontCatalogCacheEntry;
      if (isCacheEntryFresh(cachedEntry, identity)) {
        entry = cachedEntry;
      } else {
        cacheDirty = true;
        entry = {
          ...identity,
          fonts: await this.parseFontFileMetadata(filePath),
        };
      }

      nextEntries.set(filePath, entry);
      for (const font of entry.fonts) {
        nextFonts.push(font);
      }
    }

    if (nextEntries.size !== cachedEntries.size) {
      cacheDirty = true;
    }

    // 取消扫描不能发布不完整目录，也不能覆盖上一次成功扫描的缓存。
    if (this.isDisposed()) return;
    this.fonts = nextFonts;
    this.fontsByFamily = buildFamilyIndex(nextFonts);
    if (cacheDirty) {
      await writeCache(this.cacheFilePath, [...nextEntries.values()]);
    }
  }

  findByFamily(family: string): FontMetadata[] {
    return [...(this.fontsByFamily.get(normalizeFamilyName(family)) ?? [])];
  }

  allFonts(): readonly FontMetadata[] {
    return [...this.fonts];
  }

  candidatesForScript(script: ScriptClass): readonly FontMetadata[] {
    return this.fonts.filter((font) => (
      isPublicFontFamily(font.family) && hasScriptCoverage(font, script)
    ));
  }

  isReady(): boolean {
    return this.state === 'ready';
  }

  getState(): FontCatalogState {
    return this.state;
  }

  async waitUntilReady(): Promise<void> {
    if (this.state === 'ready') return;
    if (this.state !== 'scanning' || !this.activeScan) {
      throw new FontCatalogUnavailableError();
    }
    try {
      await this.activeScan;
    } catch {
      throw new FontCatalogUnavailableError();
    }
    if (!this.isReady()) throw new FontCatalogUnavailableError();
  }

  private async collectFontFiles(): Promise<readonly string[]> {
    const fontFiles: string[] = [];
    for (const root of this.scanRoots) {
      if (this.isDisposed()) return [];
      await collectFontFilesFromRoot(resolve(root), fontFiles, () => this.isDisposed());
    }
    return fontFiles.sort((first, second) => first.localeCompare(second));
  }

  private async readCache(): Promise<ReadCacheResult> {
    try {
      const raw = await readFile(this.cacheFilePath, 'utf8');
      const parsed = parseCacheFile(raw);
      return {
        entries: parsed.entries,
        isFreshCompactCache: parsed.valid && !raw.includes('\n'),
      };
    } catch {
      // 缓存文件属于本地派生数据，缺失或损坏时重建 metadata 索引即可；字体文件本体从不写入缓存。
      return { entries: new Map(), isFreshCompactCache: false };
    }
  }
}

async function collectFontFilesFromRoot(
  root: string,
  fontFiles: string[],
  isDisposed: () => boolean,
): Promise<void> {
  let entries: Dirent[];
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    // 系统字体目录可能不存在或无权限，跳过该 root，不影响其他目录。
    return;
  }

  for (const entry of entries) {
    if (isDisposed()) return;
    const entryPath = join(root, entry.name);
    if (entry.isDirectory()) {
      await collectFontFilesFromRoot(entryPath, fontFiles, isDisposed);
      continue;
    }
    if (entry.isFile() && isSupportedFontFile(entry.name)) {
      fontFiles.push(entryPath);
    }
  }
}

function isSupportedFontFile(fileName: string): boolean {
  return FONT_FILE_EXTENSIONS.has(extname(fileName).toLowerCase());
}

async function readFontFileIdentity(filePath: string): Promise<FontFileIdentity | null> {
  try {
    const fileStat = await stat(filePath);
    if (!fileStat.isFile()) {
      return null;
    }
    return {
      filePath,
      size: fileStat.size,
      mtimeMs: fileStat.mtimeMs,
    };
  } catch {
    return null;
  }
}

function isCacheEntryFresh(
  entry: FontCatalogCacheEntry | undefined,
  identity: FontFileIdentity,
): entry is FontCatalogCacheEntry {
  return entry != null
    && entry.size === identity.size
    && entry.mtimeMs === identity.mtimeMs;
}

function buildFamilyIndex(fonts: readonly FontMetadata[]): Map<string, FontMetadata[]> {
  const index = new Map<string, FontMetadata[]>();
  for (const font of fonts) {
    const familyKey = normalizeFamilyName(font.family);
    const existing = index.get(familyKey);
    if (existing == null) {
      index.set(familyKey, [font]);
    } else {
      existing.push(font);
    }
  }
  return index;
}

function normalizeFamilyName(family: string): string {
  return family.trim().toLocaleLowerCase('en-US');
}

async function writeCache(cacheFilePath: string, entries: readonly FontCatalogCacheEntry[]): Promise<void> {
  await mkdir(dirname(cacheFilePath), { recursive: true });
  // 缓存文件包含大量字形码位区间，紧凑序列化可显著缩减体积并降低冷启动反序列化耗时。
  await writeFile(cacheFilePath, JSON.stringify({
    version: CACHE_VERSION,
    entries,
  }));
}

function parseCacheFile(raw: string): {
  readonly entries: Map<string, FontCatalogCacheEntry>;
  readonly valid: boolean;
} {
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed) || parsed.version !== CACHE_VERSION || !Array.isArray(parsed.entries)) {
    return { entries: new Map(), valid: false };
  }

  const entries = new Map<string, FontCatalogCacheEntry>();
  let allValid = true;
  for (const value of parsed.entries) {
    const entry = parseCacheEntry(value);
    if (entry != null) {
      entries.set(entry.filePath, entry);
    } else {
      allValid = false;
    }
  }
  return { entries, valid: allValid };
}

function parseCacheEntry(value: unknown): FontCatalogCacheEntry | null {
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
    const font = parseCachedFontMetadata(fontValue);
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

function parseCachedFontMetadata(value: unknown): FontMetadata | null {
  if (!isRecord(value)) {
    return null;
  }

  const panose = readNumberArray(value.panose);
  const unicodeRanges = readNumberTuple4(value.unicodeRanges);
  const glyphCodePointRanges = readCodePointRanges(value.glyphCodePointRanges);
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
  return value as readonly number[];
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

function readCodePointRanges(
  value: unknown,
): readonly (readonly [number, number])[] | null {
  if (!Array.isArray(value)) return null;
  const len = value.length;
  let previousEnd = -1;
  for (let i = 0; i < len; i += 1) {
    const item: unknown = value[i];
    if (!Array.isArray(item) || item.length !== 2) return null;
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
      return null;
    }
    previousEnd = end;
  }
  return value as readonly (readonly [number, number])[];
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

function defaultScanRoots(): readonly string[] {
  const home = homedir();
  if (process.platform === 'darwin') {
    return [
      '/System/Library/Fonts',
      // PingFang 等按需字体位于系统资产库；仍只扫描字体文件和缓存 metadata。
      '/System/Library/AssetsV2/com_apple_MobileAsset_Font8',
      '/Library/Fonts',
      join(home, 'Library/Fonts'),
    ];
  }
  if (process.platform === 'win32') {
    const roots: string[] = [];
    const windowsDir = process.env.WINDIR;
    const localAppData = process.env.LOCALAPPDATA;
    if (windowsDir != null) {
      roots.push(join(windowsDir, 'Fonts'));
    }
    if (localAppData != null) {
      roots.push(join(localAppData, 'Microsoft/Windows/Fonts'));
    }
    return roots;
  }
  return [
    '/usr/share/fonts',
    '/usr/local/share/fonts',
    join(home, '.fonts'),
    join(home, '.local/share/fonts'),
  ];
}

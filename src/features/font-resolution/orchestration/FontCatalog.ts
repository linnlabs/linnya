import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import type { FontMetadata, ScriptClass } from '../definitions/types.js';
import {
  FontCatalogUnavailableError,
  type FontCatalogState,
} from '../definitions/fontCatalogQuery.js';
import { MAX_FONT_FILE_SIZE, readFontFileMetadata } from '../functions/parseFontMetadata.js';
import {
  hasScriptCoverage,
  isPublicFontFamily,
} from '../functions/scriptCoverage.js';
import {
  createCoveragePool,
  parseCacheFile,
  serializeCacheFile,
  type FontCatalogCacheEntry,
} from '../functions/fontCatalogCache.js';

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

const FONT_FILE_EXTENSIONS = new Set(['.ttf', '.otf', '.ttc']);
const STAT_CONCURRENCY = 32;

interface ReadCacheResult {
  readonly entries: Map<string, FontCatalogCacheEntry>;
  readonly isFreshCompactCache: boolean;
}

export class FontCatalog {
  private readonly scanRoots: readonly string[];
  private readonly cacheFilePath: string;
  private readonly parseFontFileMetadata: FontCatalogOptions['parseFontFileMetadata'];
  private fonts: FontMetadata[] = [];
  private fontsByFamily = new Map<string, FontMetadata[]>();
  private state: FontCatalogState = 'idle';
  private activeScan: Promise<void> | null = null;

  constructor(options: FontCatalogOptions) {
    this.scanRoots = options.scanRoots ?? defaultScanRoots();
    this.cacheFilePath = options.cacheFilePath;
    this.parseFontFileMetadata = options.parseFontFileMetadata;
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
    const files: Array<{ identity: FontFileIdentity; cached?: FontCatalogCacheEntry }> = [];
    let maxSize = 0;
    for (let offset = 0; offset < fontFiles.length; offset += STAT_CONCURRENCY) {
      if (this.isDisposed()) return;
      const slice = fontFiles.slice(offset, offset + STAT_CONCURRENCY);
      const identities = await Promise.all(slice.map(readFontFileIdentity));
      for (const identity of identities) {
        if (!identity) continue;
        const cached = cachedEntries.get(identity.filePath);
        if (isCacheEntryFresh(cached, identity)) {
          files.push({ identity, cached });
        } else {
          cacheDirty = true;
          files.push({ identity });
          if (identity.size <= MAX_FONT_FILE_SIZE) maxSize = Math.max(maxSize, identity.size);
        }
      }
    }

    // 只为未命中的字体预留地址空间，逐文件调整实际大小。热启动不分配字体缓冲。
    const storage = maxSize && !this.parseFontFileMetadata
      ? new ArrayBuffer(0, { maxByteLength: maxSize })
      : undefined;
    const parse = this.parseFontFileMetadata ?? ((path: string) => readFontFileMetadata(path, storage));
    const shareCoverage = createCoveragePool();
    try {
      for (const { identity, cached } of files) {
        if (this.isDisposed()) return;
        const fonts = cached?.fonts ?? await parse(identity.filePath);
        // 热缓存已经共享。增量扫描时新解析出的字面也要与旧字面按内容合并。
        const entry = { ...identity, fonts: cacheDirty ? fonts.map(shareCoverage) : fonts };
        nextEntries.set(identity.filePath, entry);
        for (const font of entry.fonts) nextFonts.push(font);
      }
    } finally {
      storage?.resize(0);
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
  await writeFile(cacheFilePath, serializeCacheFile(entries));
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

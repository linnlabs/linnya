import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FontCatalog, FontCatalogUnavailableError } from '../../../../features/font-resolution';
import { createNodeColdFontScan } from '../orchestration/createNodeColdFontScan';

const font = createRequire(import.meta.url).resolve('katex/dist/fonts/KaTeX_Main-Regular.ttf');
let root: string;
let cacheFilePath: string;
let entry: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'linnya-cold-font-'));
  cacheFilePath = join(root, 'catalog.json');
  entry = join(root, 'app-server-font-scan.cjs');
  await copyFile(font, join(root, '样本.ttf'));
});

afterEach(async () => { await rm(root, { recursive: true, force: true }); });

function createScanner(executablePath = process.execPath) {
  return vi.fn(createNodeColdFontScan({
    executablePath, bundleDirectory: root, systemRoot: process.env.SystemRoot,
  }));
}

describe('App Server 系统字体冷扫描', () => {
  it('通过真实 Node 解码，冷扫结果逐字节等同本地，热读和单文件增量不再启动进程', async () => {
    await build({
      entryPoints: [resolve(import.meta.dirname, '../../../../app-hosts/linnya/app-server-runtime/entry/fontScanProcessEntry.ts')],
      outfile: entry, bundle: true, platform: 'node', format: 'cjs',
    });
    const scanColdFonts = createScanner();
    const localPath = join(root, 'local.json');
    const local = new FontCatalog({ scanRoots: [root], cacheFilePath: localPath });
    const catalog = new FontCatalog({ scanRoots: [root], cacheFilePath, scanColdFonts });
    await local.scan();
    const scan = catalog.scan();
    await Promise.all([scan, catalog.waitUntilReady()]);
    expect(catalog.allFonts()).toHaveLength(1);
    expect(catalog.allFonts()).toEqual(local.allFonts());
    expect(await readFile(cacheFilePath)).toEqual(await readFile(localPath));
    await catalog.scan();
    await copyFile(font, join(root, 'second.ttf'));
    await catalog.scan();
    expect(catalog.allFonts()).toHaveLength(2);
    expect(scanColdFonts).toHaveBeenCalledTimes(1);
  });

  it.each(['missing', 'exit', 'partial'])('子进程失败或只回传部分目录时保留旧缓存，查询失败（%s）', async kind => {
    const scanColdFonts = createScanner(kind === 'missing' ? join(root, 'absent') : process.execPath);
    await writeFile(cacheFilePath, 'old');
    await writeFile(entry, kind === 'exit' ? 'process.exit(1)' : `
      process.once('message', () => process.send(JSON.stringify({ version: 6, coverage: [], entries: [] })));
    `);
    const catalog = new FontCatalog({ scanRoots: [root], cacheFilePath, scanColdFonts });
    const scan = catalog.scan();
    await Promise.all([
      expect(scan).rejects.toThrow(),
      expect(catalog.waitUntilReady()).rejects.toBeInstanceOf(FontCatalogUnavailableError),
    ]);
    expect(catalog.getState()).toBe('failed');
    expect(await readFile(cacheFilePath, 'utf8')).toBe('old');
  });

  it('停机等待正在扫描的进程退出，等待中的查询不会拿到空目录', async () => {
    const started = join(root, 'started');
    await writeFile(entry, `
      process.on('message', () => require('node:fs').writeFileSync('started', String(process.pid)));
    `);
    const catalog = new FontCatalog({ scanRoots: [root], cacheFilePath, scanColdFonts: createScanner() });
    const scan = catalog.scan();
    const query = expect(catalog.waitUntilReady()).rejects.toBeInstanceOf(FontCatalogUnavailableError);
    try {
      await vi.waitFor(async () => expect(await readFile(started, 'utf8')).toMatch(/^\d+$/u));
    } finally {
      await catalog.dispose();
    }
    await Promise.all([scan, query]);
    const pid = Number(await readFile(started, 'utf8'));
    expect(() => process.kill(pid, 0)).toThrow();
    await expect(readFile(cacheFilePath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('缓存目标不能替换时不发布内存索引，也不留下临时文件', async () => {
    await mkdir(cacheFilePath);
    const catalog = new FontCatalog({ scanRoots: [root], cacheFilePath });
    await expect(catalog.scan()).rejects.toThrow();
    expect(catalog.allFonts()).toEqual([]);
    expect(await readdir(root)).toHaveLength(2);
  });
});

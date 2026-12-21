import { existsSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';
import * as coverage from '../glyphCoverage.js';
import {
  parseFontFileMetadata,
  parseFontMetadata,
  readFontFileMetadata,
} from '../parseFontMetadata.js';

const SINGLE_FACE_FONT_CANDIDATES = [
  '/System/Library/Fonts/Symbol.ttf',
  '/System/Library/Fonts/SFNS.ttf',
  '/System/Library/Fonts/Supplemental/Arial.ttf',
  '/System/Library/Fonts/Supplemental/Georgia.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf',
] as const;

const COLLECTION_FONT_CANDIDATES = [
  '/System/Library/Fonts/Menlo.ttc',
  '/System/Library/Fonts/HelveticaNeue.ttc',
  '/System/Library/Fonts/PingFang.ttc',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
] as const;

describe('parseFontMetadata', () => {
  const singleFaceFontPath = findExistingFile(SINGLE_FACE_FONT_CANDIDATES);

  if (singleFaceFontPath == null) {
    it.skip('解析单 face 字体文件的 Office-like 排版元数据');
  } else {
    it('解析单 face 字体文件的 Office-like 排版元数据，目录异步读取保留相同身份', async () => {
      const metadata = parseFontMetadata(singleFaceFontPath);
      expect(await readFontFileMetadata(singleFaceFontPath)).toEqual(parseFontFileMetadata(singleFaceFontPath));

      expect(metadata).not.toBeNull();
      if (metadata == null) {
        return;
      }
      expect(metadata.family.length).toBeGreaterThan(0);
      expect(metadata.subfamily.length).toBeGreaterThan(0);
      expect(metadata.postscriptName.length).toBeGreaterThan(0);
      expect(metadata.faceIndex).toBe(0);
      expect(metadata.faceFingerprint).toMatch(/^[a-f0-9]{64}$/u);
      expect(metadata.panose).toHaveLength(10);
      expect(metadata.unicodeRanges).toHaveLength(4);
      expect(metadata.glyphCodePointRanges.length).toBeGreaterThan(0);
      expect(metadata.avgCharWidth).toBeGreaterThan(0);
      expect(metadata.avgCharWidth).toBeLessThan(2);
      expect(metadata.winAscent).toBeGreaterThan(0);
      expect(metadata.winDescent).toBeGreaterThanOrEqual(0);
    });
  }

  const collectionFontPath = findExistingFile(COLLECTION_FONT_CANDIDATES);

  if (collectionFontPath == null) {
    it.skip('把 .ttc collection 枚举为多个 font face');
  } else {
    it('异步扫描首个字面的 cmap 后，已排队的请求能在下一个字面前运行', async () => {
      const compress = coverage.compressGlyphCodePointRanges;
      const calls = vi.spyOn(coverage, 'compressGlyphCodePointRanges');
      let decodedAtNextTurn = 0;
      // 在解码期间排队，避免把打开文件本身的异步 I/O 算成字面之间的让出。
      calls.mockImplementationOnce(points => {
        void nextTurn().then(() => { decodedAtNextTurn = calls.mock.calls.length; });
        return compress(points);
      });
      try {
        const metadata = await readFontFileMetadata(collectionFontPath);
        expect(metadata.length).toBeGreaterThan(1);
        expect(decodedAtNextTurn).toBe(1);
      } finally {
        calls.mockRestore();
      }
    });

    it('同步和异步读取 .ttc collection 均保留全部 face 及相同指纹', async () => {
      const metadataList = parseFontFileMetadata(collectionFontPath);
      const storage = new ArrayBuffer(0, { maxByteLength: statSync(collectionFontPath).size });
      const scanned = await readFontFileMetadata(collectionFontPath, storage);
      // 目录扫描结束立即交还空间，所有字面仍应能独立使用。
      storage.resize(0);
      expect(scanned).toEqual(metadataList);

      expect(metadataList.length).toBeGreaterThan(1);
      metadataList.forEach((metadata, faceIndex) => {
        expect(metadata.filePath).toBe(collectionFontPath);
        expect(metadata.faceIndex).toBe(faceIndex);
        expect(metadata.postscriptName.length).toBeGreaterThan(0);
        expect(metadata.faceFingerprint).toMatch(/^[a-f0-9]{64}$/u);
        expect(metadata.panose).toHaveLength(10);
        expect(metadata.glyphCodePointRanges.length).toBeGreaterThan(0);
      });

      const firstFace = metadataList[0];
      expect(firstFace).toBeDefined();
      if (firstFace == null) {
        return;
      }

      const namedFace = parseFontMetadata(collectionFontPath, {
        postscriptName: firstFace.postscriptName,
      });
      expect(namedFace?.postscriptName).toBe(firstFace.postscriptName);
      expect(namedFace?.faceFingerprint).toBe(firstFace.faceFingerprint);
    });
  }

  it('损坏、不支持或无法读取的外部字体文件返回 null/空列表', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'linnya-font-resolution-'));
    const corruptFontPath = join(dir, 'corrupt.ttf');
    writeFileSync(corruptFontPath, 'not a font');

    expect(parseFontMetadata(corruptFontPath)).toBeNull();
    expect(parseFontFileMetadata(corruptFontPath)).toEqual([]);
    expect(await readFontFileMetadata(corruptFontPath)).toEqual([]);
    expect(await readFontFileMetadata(join(dir, 'missing.ttf'))).toEqual([]);
  });
});

function findExistingFile(candidates: readonly string[]): string | null {
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/// <reference lib="es2024.arraybuffer" />
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import { create, openSync } from 'fontkit';
import type { FontKitCollection, FontKitFont } from 'fontkit';
import type { FontMetadata } from '../definitions/types.js';
import { compressGlyphCodePointRanges } from './glyphCoverage.js';

interface ParseFontMetadataOptions {
  postscriptName?: string;
}

type FontKitOpenResult = FontKitFont | FontKitCollection;

export function parseFontMetadata(filePath: string, options: ParseFontMetadataOptions = {}): FontMetadata | null {
  try {
    const fileFingerprint = hashFontFile(filePath);
    const opened = openSync(filePath, options.postscriptName);
    if (isFontCollection(opened)) {
      return null;
    }

    return buildMetadata(filePath, opened, 0, fileFingerprint);
  } catch {
    // 字体文件来自系统目录或用户机器，损坏/不支持时跳过该文件，避免扫描流程被外部输入打断。
    return null;
  }
}

export function parseFontFileMetadata(filePath: string): readonly FontMetadata[] {
  try {
    const fileFingerprint = hashFontFile(filePath);
    return fontFaces(openSync(filePath))
      .map((font, faceIndex) => buildMetadata(filePath, font, faceIndex, fileFingerprint))
      .filter(metadata => metadata != null);
  } catch {
    // 同 parseFontMetadata：系统字体目录是外部边界，坏文件不应中断整个 catalog 扫描。
    return [];
  }
}

// 与原来 fontkit.open 使用的 Node readFile 一致，超出单文件读取上限的外部文件不参与分配。
export const MAX_FONT_FILE_SIZE = 0x7FFF_FFFF;
const READ_CHUNK_BYTES = 512 * 1024;

/** 目录串行借用同一块空间。fontkit 惰性读取表，返回前必须把所有字面转成独立的元数据。 */
export async function readFontFileMetadata(
  filePath: string,
  storage?: ArrayBuffer,
): Promise<readonly FontMetadata[]> {
  try {
    const file = await open(filePath, 'r');
    const hash = createHash('sha256');
    let bytes: Buffer;
    try {
      const { size } = await file.stat();
      if (size > MAX_FONT_FILE_SIZE) return [];
      // 只提交当前文件需要的页，读取较小文件时就能交还上一个大集合的空间。
      storage?.resize(size);
      bytes = storage ? Buffer.from(storage) : Buffer.allocUnsafeSlow(size);
      // 指纹和解码消费同一份字节。按实际读取长度推进，提前 EOF 时不能解析上一份文件的尾部。
      for (let offset = 0; offset < size;) {
        const length = Math.min(READ_CHUNK_BYTES, size - offset);
        const { bytesRead } = await file.read(bytes, offset, length);
        if (bytesRead === 0) return [];
        hash.update(bytes.subarray(offset, offset + bytesRead));
        offset += bytesRead;
      }
    } finally {
      await file.close();
    }
    const fileFingerprint = hash.digest('hex');
    const faces = fontFaces(create(bytes));
    const metadataList: FontMetadata[] = [];
    const collectionCoverage = faces.length > 1 ? new Map<string, FontMetadata['glyphCodePointRanges']>() : undefined;
    for (const [faceIndex, font] of faces.entries()) {
      // fontkit 首次读取 characterSet 会同步解码 cmap。从首个字面起就分轮执行，
      // 否则文件 I/O 回调和紧随其后的 immediate 会在下次轮询 RPC 前连解两个字面。
      if (faces.length > 1) await yieldToEventLoop();
      const metadata = buildMetadata(filePath, font, faceIndex, fileFingerprint, collectionCoverage);
      if (metadata != null) metadataList.push(metadata);
    }
    return metadataList;
  } catch {
    // 与同步入口一致：损坏或无法读取的外部字体不应阻断整个目录扫描。
    return [];
  }
}

function fontFaces(opened: FontKitOpenResult): readonly FontKitFont[] {
  return isFontCollection(opened) ? opened.fonts : [opened];
}

function isFontCollection(opened: FontKitOpenResult): opened is FontKitCollection {
  return 'fonts' in opened && opened.type === 'TTC';
}

function buildMetadata(
  filePath: string,
  font: FontKitFont,
  faceIndex: number,
  fileFingerprint: string,
  collectionCoverage?: Map<string, FontMetadata['glyphCodePointRanges']>,
): FontMetadata | null {
  // fontkit 遇到无法解码的 name 记录可能返回字节视图，不能把借用的缓冲区带出扫描。
  const { familyName, subfamilyName, postscriptName } = font;
  if (typeof familyName !== 'string' || typeof subfamilyName !== 'string' || typeof postscriptName !== 'string') {
    return null;
  }
  const os2 = font['OS/2'];
  if (os2 == null || !hasRequiredVerticalMetrics(os2) || font.unitsPerEm <= 0) {
    return null;
  }

  const unicodeRanges = toNumberTuple4(os2.ulCharRange);
  if (unicodeRanges == null || os2.panose.length !== 10) {
    return null;
  }

  // TTC 字面可共用文件中同一张 cmap，fontkit 会为每个字面独立展开。偏移仅在本文件内有效。
  const cmap = collectionCoverage && font.directory.tables.cmap;
  const key = cmap && `${cmap.offset}:${cmap.length}`;
  let glyphCodePointRanges = key && collectionCoverage?.get(key);
  if (!glyphCodePointRanges) {
    glyphCodePointRanges = compressGlyphCodePointRanges(font.characterSet);
    if (key) collectionCoverage?.set(key, glyphCodePointRanges);
  }

  return {
    family: familyName,
    subfamily: subfamilyName,
    postscriptName,
    filePath,
    faceIndex,
    faceFingerprint: createFaceFingerprint(fileFingerprint, faceIndex, postscriptName),
    panose: [...os2.panose],
    unicodeRanges,
    glyphCodePointRanges,
    codePageRanges: toOptionalNumberTuple2(os2.codePageRange),
    isFixedPitch: font.post?.isFixedPitch === 1,
    avgCharWidth: normalizeMetric(os2.xAvgCharWidth, font.unitsPerEm),
    xHeight: normalizeOptionalMetric(os2.xHeight, font.unitsPerEm),
    capHeight: normalizeOptionalMetric(os2.capHeight, font.unitsPerEm),
    winAscent: normalizeMetric(os2.winAscent, font.unitsPerEm),
    winDescent: normalizeMetric(os2.winDescent, font.unitsPerEm),
    typoAscent: normalizeMetric(os2.typoAscender, font.unitsPerEm),
    typoDescent: normalizeMetric(os2.typoDescender, font.unitsPerEm),
    typoLineGap: normalizeMetric(os2.typoLineGap, font.unitsPerEm),
    useTypoMetrics: os2.fsSelection.useTypoMetrics,
    // 平台只暴露 regular/bold 两档；Semibold 是 CSS bold 在 PingFang 等字体中的实际匹配字面。
    // 这类字体没有 fsSelection.bold，若忽略 weight class，测量会始终退回 Regular。
    bold: os2.fsSelection.bold || os2.usWeightClass >= 600,
    italic: os2.fsSelection.italic || os2.fsSelection.oblique,
  };
}

function hashFontFile(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function createFaceFingerprint(
  fileFingerprint: string,
  faceIndex: number,
  postscriptName: string,
): string {
  return createHash('sha256')
    .update(fileFingerprint)
    .update('\0')
    .update(String(faceIndex))
    .update('\0')
    .update(postscriptName)
    .digest('hex');
}

function hasRequiredVerticalMetrics(os2: FontKitFont['OS/2']): os2 is NonNullable<FontKitFont['OS/2']> & {
  typoAscender: number;
  typoDescender: number;
  typoLineGap: number;
  winAscent: number;
  winDescent: number;
} {
  return (
    os2 != null
    && os2.typoAscender != null
    && os2.typoDescender != null
    && os2.typoLineGap != null
    && os2.winAscent != null
    && os2.winDescent != null
  );
}

function normalizeMetric(value: number, unitsPerEm: number): number {
  return value / unitsPerEm;
}

function normalizeOptionalMetric(value: number | undefined, unitsPerEm: number): number | undefined {
  return value == null ? undefined : normalizeMetric(value, unitsPerEm);
}

function toNumberTuple4(values: readonly number[]): readonly [number, number, number, number] | null {
  if (values.length !== 4) {
    return null;
  }
  const [first, second, third, fourth] = values;
  if (first == null || second == null || third == null || fourth == null) {
    return null;
  }
  return [first, second, third, fourth];
}

function toOptionalNumberTuple2(values: readonly number[] | undefined): readonly [number, number] | undefined {
  if (values == null || values.length !== 2) {
    return undefined;
  }
  const [first, second] = values;
  if (first == null || second == null) {
    return undefined;
  }
  return [first, second];
}

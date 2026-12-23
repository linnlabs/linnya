import { fromBuffer, type Entry } from 'yauzl';
import { WebFailureError } from '../../../shared/webFailure';
import type { WebFilePayload } from '../definitions/webFileAcquisition';
import {
  detectSupportedImageMediaType,
  imageFileExtensionForMediaType,
  ImageInspectionError,
  inspectImageBytes,
} from '../../../../../shared/media/image-inspection';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const CSV_MIMES = new Set(['text/csv', 'application/csv']);
const IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'image/webp']);
/** 解码前的像素上限：约 1 亿像素，防止小文件声明超大画布耗尽内存。 */
const MAX_IMAGE_PIXELS = 100_000_000;
const XLSX_WORKBOOK_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';

/** 响应头只决定下载预算；实际字节仍须通过下面的类型校验才能保存。 */
export function getWebFileFormat(contentType: string): WebFilePayload['format'] | undefined {
  const mimeType = contentType.split(';', 1)[0]?.trim().toLowerCase();
  if (mimeType === 'application/pdf') return 'pdf';
  if (mimeType === XLSX_MIME) return 'xlsx';
  if (mimeType && CSV_MIMES.has(mimeType)) return 'csv';
  // 图片格式以实际字节为准（见 validateImage），这里只用于选择文件下载预算。
  if (mimeType && IMAGE_MIMES.has(mimeType)) return mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  return undefined;
}

function invalidFile(): WebFailureError {
  return new WebFailureError(
    'unsupported_mime',
    '文件内容与允许的 PDF、CSV、XLSX 类型不符，或包含宏/超出容器检查预算；未保存文件。'
  );
}

/** 只检查 ZIP 目录及小型内容类型声明，不解压工作表、更不执行 Office 内容。 */
async function validateXlsx(bytes: Uint8Array): Promise<void> {
  const { DOMParser } = await import('linkedom');
  return new Promise<void>((resolve, reject) => {
    fromBuffer(
      Buffer.from(bytes),
      { lazyEntries: true, validateEntrySizes: true, strictFileNames: true },
      (error, zip) => {
        if (error || !zip) {
          reject(invalidFile());
          return;
        }
        let entries = 0;
        let expandedBytes = 0;
        let workbook = false;
        let contentTypes = false;
        const names = new Set<string>();
        const fail = (): void => {
          zip.close();
          reject(invalidFile());
        };
        zip.on('error', fail);
        zip.on('end', () => {
          zip.close();
          if (workbook && contentTypes) resolve();
          else reject(invalidFile());
        });
        zip.on('entry', (entry: Entry) => {
          entries += 1;
          expandedBytes += entry.uncompressedSize;
          if (
            entries > 4096 ||
            expandedBytes > 50 * 1024 * 1024 ||
            names.has(entry.fileName) ||
            (entry.generalPurposeBitFlag & 1) !== 0 ||
            /vba|macrosheets/i.test(entry.fileName)
          ) {
            fail();
            return;
          }
          names.add(entry.fileName);
          if (entry.fileName === 'xl/workbook.xml') workbook = true;
          if (entry.fileName !== '[Content_Types].xml') {
            zip.readEntry();
            return;
          }
          if (entry.uncompressedSize > 64 * 1024) {
            fail();
            return;
          }
          zip.openReadStream(entry, (streamError, stream) => {
            if (streamError || !stream) {
              fail();
              return;
            }
            const chunks: Buffer[] = [];
            let size = 0;
            stream.on('error', fail);
            stream.on('data', (chunk: Buffer) => {
              size += chunk.length;
              if (size > 64 * 1024) {
                stream.destroy();
                fail();
                return;
              }
              chunks.push(chunk);
            });
            stream.on('end', () => {
              const xml = Buffer.concat(chunks).toString('utf8');
              if (/macroEnabled|vbaProject|macrosheet|<!DOCTYPE|<!ENTITY/i.test(xml)) {
                fail();
                return;
              }
              // OOXML 的元素和属性名区分大小写，只接纳直接声明的工作簿类型。
              const types = new DOMParser().parseFromString(xml, 'text/xml');
              const workbookTypes = types.querySelectorAll('Types > Override[PartName="/xl/workbook.xml"]');
              if (
                workbookTypes.length !== 1 ||
                workbookTypes[0].getAttribute('ContentType') !== XLSX_WORKBOOK_TYPE
              ) {
                fail();
                return;
              }
              contentTypes = true;
              zip.readEntry();
            });
          });
        });
        zip.readEntry();
      }
    );
  });
}

/** 按签名认格式，再完整解码一遍：截断、伪装或超大画布都不保存。格式取实际字节，不取响应头或 URL。 */
async function validateImage(bytes: Uint8Array): Promise<WebFilePayload> {
  const buffer = Buffer.from(bytes);
  const mediaType = detectSupportedImageMediaType(buffer);
  if (!mediaType) {
    throw new WebFailureError('unsupported_mime', '图片内容不是 JPEG、PNG 或 WebP；未保存文件。');
  }
  try {
    const inspected = await inspectImageBytes({ bytes: buffer, maxImagePixels: MAX_IMAGE_PIXELS });
    return {
      bytes,
      format: imageFileExtensionForMediaType(inspected.mediaType),
      image: { width: inspected.displayWidth, height: inspected.displayHeight },
    };
  } catch (error) {
    if (!(error instanceof ImageInspectionError)) throw error;
    throw new WebFailureError(
      'unsupported_mime',
      error.code === 'image_pixel_limit_exceeded'
        ? '图片像素数超过 1 亿上限；未保存文件。'
        : '图片无法完整解码（可能已截断或损坏）；未保存文件。',
    );
  }
}

export async function validateWebFile(input: {
  mimeType: string;
  bytes: Uint8Array;
  decodedText: string;
  finalUrl?: string;
}): Promise<WebFilePayload | undefined> {
  const { bytes, mimeType } = input;
  const prefix = Buffer.from(bytes.subarray(0, 32)).toString('latin1');
  let format = getWebFileFormat(mimeType);
  if (!format && mimeType.toLowerCase() === 'application/octet-stream') {
    // 通用 MIME 不足以证明类型。PDF 看签名，ZIP 仍须通过完整 XLSX 容器检查。
    if (/^%PDF-[12]\.\d(?:\s|$)/.test(prefix)) format = 'pdf';
    else if (prefix.startsWith('PK\x03\x04')) format = 'xlsx';
    else if (detectSupportedImageMediaType(Buffer.from(bytes.subarray(0, 16)))) format = 'jpg';
    else if (input.finalUrl && /\.csv$/i.test(new URL(input.finalUrl).pathname)) {
      // CSV 无魔数：还需明确的格式线索和表格文本形状；不把任意文本当 CSV 保存。
      const lines = input.decodedText.trim().split(/\r?\n/, 2);
      if (lines.length === 2 && [',', ';', '\t'].some(delimiter =>
        lines.every(line => line.includes(delimiter)))) format = 'csv';
    }
  }
  if (format === 'jpg' || format === 'png' || format === 'webp') return validateImage(bytes);
  if (format === 'pdf') {
    if (!/^%PDF-[12]\.\d(?:\s|$)/.test(prefix)) throw invalidFile();
    return { bytes, format: 'pdf' };
  }
  if (format === 'xlsx') {
    if (!prefix.startsWith('PK\x03\x04')) throw invalidFile();
    await validateXlsx(bytes);
    return { bytes, format: 'xlsx' };
  }
  if (format === 'csv') {
    // CSV 没有魔数。按声明的文本编码解码，拒绝二进制控制符及常见伪装正文；不执行公式。
    if (
      !input.decodedText.trim() ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffd]/.test(input.decodedText) ||
      /^(?:PK\x03\x04|%PDF-|\x7fELF)/.test(prefix) ||
      /^\s*(?:<!doctype\s+html|<html\b|<script\b)/i.test(input.decodedText)
    )
      throw invalidFile();
    return { bytes, format: 'csv' };
  }
  return undefined;
}

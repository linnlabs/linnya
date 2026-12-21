import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

// HarfBuzz 的静态横向 advance 取自 hmtx。轮廓不参与字符映射与字形替换。
// 带变化轴、轮廓定位或其他 shaping 引擎的集合仍交付原件，不推断它们是否使用轮廓。
const FULL_FONT_TABLES = new Set(['fvar', 'gvar', 'CFF2', 'HVAR', 'GPOS', 'kerx', 'Silf']);
const OMITTED_TABLES = new Set(['glyf', 'loca', 'CFF ', 'DSIG']);
const REQUIRED_TABLES = ['head', 'maxp', 'cmap', 'hhea', 'hmtx'];

interface Table {
  readonly record: Buffer;
  readonly source: number;
  readonly length: number;
}

interface FaceDirectory {
  readonly signature: number;
  readonly tables: Table[];
}

type ReadRange = (offset: number, length: number, target?: Buffer<ArrayBuffer>) => Buffer<ArrayBuffer>;

function readDirectories(read: ReadRange): FaceDirectory[] | null {
  const header = read(0, 12);
  if (header.toString('latin1', 0, 4) !== 'ttcf') return null;
  const offsets = read(12, header.readUInt32BE(8) * 4);
  const faces: FaceDirectory[] = [];
  for (let i = 0; i < offsets.length; i += 4) {
    const offset = offsets.readUInt32BE(i);
    const face = read(offset, 12);
    const directory = read(offset + 12, face.readUInt16BE(4) * 16);
    const tables: Table[] = [];
    const tags = new Set<string>();
    for (let j = 0; j < directory.length; j += 16) {
      const record = directory.subarray(j, j + 16);
      const tag = record.toString('latin1', 0, 4);
      if (FULL_FONT_TABLES.has(tag)) return null;
      tags.add(tag);
      if (OMITTED_TABLES.has(tag)) continue;
      tables.push({ record, source: record.readUInt32BE(8), length: record.readUInt32BE(12) });
    }
    if (!REQUIRED_TABLES.every(tag => tags.has(tag)) || (!tags.has('glyf') && !tags.has('CFF '))) return null;
    faces.push({ signature: face.readUInt32BE(0), tables });
  }
  return faces;
}

/** TTC 的表位置相对文件起点。保留字面编号和共享表，重新生成不带文件签名的 v1 目录。 */
function buildAdvanceCollection(faces: FaceDirectory[], read: ReadRange, fileSize: number): ArrayBuffer {
  const shared = new Map<string, { source: number; length: number; target: number }>();
  let offset = 12 + faces.length * 4;
  let size = faces.reduce((sum, face) => sum + 12 + face.tables.length * 16, offset);
  for (const { tables } of faces) {
    for (const table of tables) {
      const key = `${table.source}:${table.length}`;
      let range = shared.get(key);
      if (!range) {
        range = { source: table.source, length: table.length, target: size };
        shared.set(key, range);
        size += Math.ceil(table.length / 4) * 4;
      }
      table.record.writeUInt32BE(range.target, 8);
    }
  }
  if (size > fileSize) throw new Error('TTC table directory exceeds file size');
  const bytes = new ArrayBuffer(size);
  const result = Buffer.from(bytes);
  result.write('ttcf');
  result.writeUInt32BE(0x00010000, 4);
  result.writeUInt32BE(faces.length, 8);
  for (const [index, face] of faces.entries()) {
    result.writeUInt32BE(offset, 12 + index * 4);
    const count = face.tables.length;
    const selector = Math.floor(Math.log2(count));
    const range = 16 * 2 ** selector;
    result.writeUInt32BE(face.signature, offset);
    result.writeUInt16BE(count, offset + 4);
    result.writeUInt16BE(range, offset + 6);
    result.writeUInt16BE(selector, offset + 8);
    result.writeUInt16BE(count * 16 - range, offset + 10);
    offset += 12;
    for (const { record } of face.tables) {
      record.copy(result, offset);
      offset += 16;
    }
  }
  for (const { source, length, target } of shared.values()) {
    read(source, length, result.subarray(target, target + length));
  }
  return bytes;
}

/** 仅供横向测量的私有 Blob。完整文件路径也直接读进独占缓冲，避免再切一份。 */
export function readAdvanceFont(filePath: string): ArrayBuffer {
  const fd = openSync(filePath, 'r');
  try {
    const size = fstatSync(fd).size;
    const read: ReadRange = (offset, length, target) => {
      if (offset + length > size) throw new Error('Font table exceeds file size');
      const bytes = target ?? Buffer.alloc(length);
      let done = 0;
      while (done < length) {
        const count = readSync(fd, bytes, done, length - done, offset + done);
        if (!count) throw new Error('Unexpected end of font file');
        done += count;
      }
      return bytes;
    };
    const faces = /\.ttc$/i.test(filePath) ? readDirectories(read) : null;
    return faces ? buildAdvanceCollection(faces, read, size) : read(0, size).buffer;
  } finally {
    closeSync(fd);
  }
}

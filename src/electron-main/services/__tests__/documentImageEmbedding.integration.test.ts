import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MediaInvalidFilePathError, MediaPathNotAllowedError } from 'src/features/system/media/definitions/mediaErrors';
import { getDocumentMediaPath, getWorkspaceRoot, setWorkspaceRoot } from 'src/shared/utils/pathManager';
import { assertReadablePath } from '../../ipc/handlers/system/media-path-rules';
import { embedImageBytes, embedImageFile } from '../mediaService';

let originalRoot: string;
let sandbox: string;
let workspace: string;
let media: string;
let sourcePath: string;
const bytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47);

beforeEach(async () => {
  originalRoot = getWorkspaceRoot();
  sandbox = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'linnya-doc-image-')));
  workspace = setWorkspaceRoot(path.join(sandbox, 'workspace'));
  media = getDocumentMediaPath({ ensureDirectory: false });
  sourcePath = path.join(sandbox, 'picture.png');
  await fs.writeFile(sourcePath, bytes);
});

afterEach(async () => {
  vi.restoreAllMocks();
  setWorkspaceRoot(originalRoot);
  await fs.rm(sandbox, { recursive: true, force: true });
});

function paste(documentNodeId: string) {
  return embedImageBytes({ documentNodeId, imageDataBuffer: bytes.buffer, extension: 'png' });
}

function pick(documentNodeId: string) {
  return embedImageFile({ documentNodeId, sourcePath });
}

it('首次粘贴和选图创建私有副本，原图移除后定位仍可读，副本缺失仍报 ENOENT', async () => {
  const results = await Promise.all([paste('doc'), pick('doc')]);
  await fs.unlink(sourcePath);
  expect(await fs.readdir(path.join(media, 'doc'))).toHaveLength(2);
  for (const result of results) {
    const prefix = 'media://load/doc-image/';
    if (!result.locator?.startsWith(prefix)) throw new Error('Missing document image locator');
    const relative = Buffer.from(result.locator.slice(prefix.length), 'base64url').toString();
    const read = () => assertReadablePath(relative, 'doc-image');
    const { filePath } = await read();
    expect(path.dirname(filePath)).toBe(await fs.realpath(path.join(media, 'doc')));
    expect(await fs.readFile(filePath)).toEqual(Buffer.from(bytes));
    await fs.unlink(filePath);
    await expect(read()).rejects.toMatchObject({ code: 'ENOENT' });
  }
  await expect(pick('doc')).rejects.toMatchObject({ code: 'ENOENT' });
});

it('已有的越界文档目录拒绝选图、粘贴和读取，目标消失仍按越界处理', async () => {
  const outside = path.join(sandbox, 'outside');
  await fs.mkdir(outside);
  await fs.mkdir(media);
  const link = path.join(media, 'doc');
  await fs.symlink(outside, link, 'junction');
  const copyFile = vi.spyOn(fs, 'copyFile');
  const writeFile = vi.spyOn(fs, 'writeFile');
  const lstat = vi.spyOn(fs, 'lstat');
  for (const exists of [true, false]) {
    if (!exists) {
      expect(await fs.readdir(outside)).toEqual([]);
      await fs.rmdir(outside);
    }
    await expect(pick('doc')).rejects.toBeInstanceOf(MediaPathNotAllowedError);
    await expect(paste('doc')).rejects.toBeInstanceOf(MediaPathNotAllowedError);
    await expect(assertReadablePath('doc/picture.png', 'doc-image')).rejects.toBeInstanceOf(MediaPathNotAllowedError);
  }
  expect(copyFile).not.toHaveBeenCalled();
  expect(writeFile).not.toHaveBeenCalled();
  expect(lstat.mock.calls.every(([entry]) => !String(entry).startsWith(outside))).toBe(true);
});

it('媒体根被替换时不在外部创建子目录，也不允许借用另一篇文档的目录', async () => {
  const outside = path.join(sandbox, 'outside');
  await fs.mkdir(outside);
  await fs.symlink(outside, media, 'junction');
  await expect(pick('doc')).rejects.toBeInstanceOf(MediaPathNotAllowedError);
  await expect(paste('doc')).rejects.toBeInstanceOf(MediaPathNotAllowedError);
  expect(await fs.readdir(outside)).toEqual([]);

  await fs.unlink(media);
  const other = path.join(media, 'other');
  await fs.mkdir(other, { recursive: true });
  await fs.symlink(other, path.join(media, 'doc'), 'junction');
  await expect(pick('doc')).rejects.toBeInstanceOf(MediaPathNotAllowedError);
  expect(await fs.readdir(other)).toEqual([]);
});

it('文档 ID 不能折叠目录或被改写到另一文档的路径段', async () => {
  for (const id of ['.', '..', '../other', 'a/b', 'a\\b']) {
    await expect(paste(id)).rejects.toBeInstanceOf(MediaInvalidFilePathError);
    await expect(pick(id)).rejects.toBeInstanceOf(MediaInvalidFilePathError);
  }
  expect(await fs.readdir(workspace)).toEqual([]);
});

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MediaFileExtensionNotAllowedError,
  MediaInvalidFilePathError,
  MediaPathNotAllowedError,
} from '../../../../features/system/media/definitions/mediaErrors';
import { assertReadablePath } from './media-path-rules';

let sandbox: string;
let workspace: string;

beforeEach(async () => {
  sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'linnya-media-rules-'));
  workspace = path.join(sandbox, 'workspace');
  vi.stubEnv('LINNYA_DEV_INSTANCE_ROOT', sandbox);
  vi.stubEnv('LINNYA_WORKSPACE_DIR', workspace);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(sandbox, { recursive: true, force: true });
});

async function createFile(root: string, name: string): Promise<string> {
  const filePath = path.join(workspace, root, name);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, 'fixture');
  return filePath;
}

describe('media path rules', () => {
  it('uses absolute paths for local files and relative locators for document images', async () => {
    const filePath = await createFile('DocumentMedia', path.join('doc-1', 'image.png'));
    await expect(assertReadablePath('relative.png', 'image')).rejects.toBeInstanceOf(MediaInvalidFilePathError);
    await expect(assertReadablePath(filePath, 'doc-image')).rejects.toBeInstanceOf(MediaInvalidFilePathError);
    await expect(assertReadablePath('doc-1/../image.png', 'doc-image')).rejects.toBeInstanceOf(MediaInvalidFilePathError);
    await expect(assertReadablePath('doc-1/image.png', 'doc-image')).resolves.toMatchObject({
      filePath: await fs.realpath(filePath),
    });
  });

  it('keeps extension limits for content reads while allowing other files for metadata and reveal', async () => {
    const textPath = await createFile('ResourceLibrary', 'notes.txt');
    await expect(assertReadablePath(textPath, 'image')).rejects.toBeInstanceOf(MediaFileExtensionNotAllowedError);

    const realPath = await fs.realpath(textPath);
    await expect(assertReadablePath(textPath, 'metadata')).resolves.toMatchObject({ filePath: realPath });
    await expect(assertReadablePath(textPath, 'show')).resolves.toMatchObject({ filePath: realPath });
  });

  it('separates image and audio extension policies', async () => {
    const audioPath = await createFile('AudioRecordings', 'recording.webm');
    await expect(assertReadablePath(audioPath, 'audio')).resolves.toMatchObject({
      filePath: await fs.realpath(audioPath),
    });
    await expect(assertReadablePath(audioPath, 'image')).rejects.toBeInstanceOf(MediaFileExtensionNotAllowedError);
  });

  it('does not widen managed roots to a directory with the same prefix', async () => {
    const outside = await createFile('ResourceLibraryArchive', 'image.png');
    await expect(assertReadablePath(outside, 'image')).rejects.toBeInstanceOf(MediaPathNotAllowedError);
  });
});

import type { Stats } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'path';
import {
  getArtifactsRootPath,
  getAudioRecordingsPath,
  getConversationWorkDirectoriesPath,
  getDocumentMediaPath,
  getDocumentsPath,
  getResourceLibraryPath,
  getUploadsPath,
  getWorkspaceDataPath,
} from '../../../../shared/utils/pathManager';
import {
  MediaFileExtensionNotAllowedError,
  MediaInvalidFilePathError,
  MediaPathNotFileError,
} from '../../../../features/system/media/definitions/mediaErrors';
import { resolveDocImageInputPath } from '../../../../features/system/media/functions/resolveDocImageInputPath';
import { resolveManagedReadPath } from '../../../../features/system/media/functions/resolveManagedReadPath';
import { getReadGrantTarget, isReadGranted } from './file-read-grants';

type ReadPathOperation =
  | 'image'
  | 'generated-image'
  | 'doc-image'
  | 'audio'
  | 'metadata'
  | 'show';

interface ReadableFile {
  readonly filePath: string;
  readonly stat: Stats;
}

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.svg']);
const AUDIO_EXTENSIONS = new Set([
  '.webm',
  '.ogg',
  '.opus',
  '.wav',
  '.mp3',
  '.m4a',
  '.aac',
  '.flac',
]);

const addressOnly = { ensureDirectory: false };

function getReadRootCandidates(): string[] {
  return [
    getConversationWorkDirectoriesPath(addressOnly),
    getDocumentMediaPath(addressOnly),
    getAudioRecordingsPath(addressOnly),
    getResourceLibraryPath(addressOnly),
    getUploadsPath(addressOnly),
    getDocumentsPath(addressOnly),
    getArtifactsRootPath(addressOnly),
    getWorkspaceDataPath(addressOnly),
  ];
}

async function resolveAuthorizedReadPath(filePath: unknown, operation: ReadPathOperation): Promise<string> {
  if (typeof filePath !== 'string' || filePath.trim().length === 0) {
    throw new MediaInvalidFilePathError(operation);
  }

  if (operation === 'doc-image') {
    // 文档图片 locator 只在 DocumentMedia 内有效，不能借其他受管根或会话授权越界。
    return resolveDocImageInputPath(filePath);
  }
  if (!path.isAbsolute(filePath)) throw new MediaInvalidFilePathError(operation);

  const requestedPath = path.resolve(filePath);
  const grantedTarget = getReadGrantTarget(requestedPath);
  if (grantedTarget !== undefined && (await fs.realpath(requestedPath)) === grantedTarget) {
    return grantedTarget;
  }

  return resolveManagedReadPath(requestedPath, { roots: getReadRootCandidates(), isReadGranted });
}

function assertExtensionAllowed(filePath: string, operation: ReadPathOperation): void {
  const extension = path.extname(filePath).toLowerCase();

  if (
    (operation === 'image' || operation === 'generated-image' || operation === 'doc-image') &&
    !IMAGE_EXTENSIONS.has(extension)
  ) {
    throw new MediaFileExtensionNotAllowedError(filePath, operation);
  }

  if (operation === 'audio' && !AUDIO_EXTENSIONS.has(extension)) {
    throw new MediaFileExtensionNotAllowedError(filePath, operation);
  }
}

export async function assertReadablePath(filePath: unknown, operation: ReadPathOperation): Promise<ReadableFile> {
  const realPath = await resolveAuthorizedReadPath(filePath, operation);
  const stat = await fs.stat(realPath);
  if (!stat.isFile()) throw new MediaPathNotFileError(realPath);
  assertExtensionAllowed(realPath, operation);
  return { filePath: realPath, stat };
}

export async function assertRevealablePath(filePath: string): Promise<string> {
  return (await assertReadablePath(filePath, 'show')).filePath;
}
